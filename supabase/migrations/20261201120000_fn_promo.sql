-- 0028 promo codes (should-have S1, behind FEATURE_PROMO in the app).
--
-- Rules, in one place:
--  * A code belongs to ONE event. Case-insensitive. Active, and inside its optional window.
--  * percent: discount = round half up (subtotal * value / 100). amount: min(value, subtotal). It applies to the TICKET SUBTOTAL only;
--    the fee is never discounted, so the total always stays above zero (free tickets are out of scope).
--  * The price is decided and stored when the ORDER is created (discount_cents, promo_code_id), exactly like the rest of the money.
--  * A use is COUNTED when the payment succeeds (used_count), not when the order is created, so an abandoned or failed checkout never
--    burns a use and needs no release path. To keep the last use from being sold twice, creating an order counts the live pending orders
--    that already carry the code against max_uses (under a lock on the code row), so at most max_uses orders can be in flight or paid.
--  * A real payment must NEVER fail because of a promo edge case: the count is capped at max_uses instead of violating its CHECK.
--  * Crew Plan seats are not discounted (their orders pass no code).
--
-- Lock order: the code row is locked after the tier (L1) and before the hold item (L3), so it cannot deadlock with the order paths.

-- Decide a code for a subtotal. Returns {ok, discount_cents, reason, promo_id}. Locks the code row when p_lock is true.
create or replace function public._promo_quote(p_event uuid, p_code text, p_subtotal integer, p_lock boolean)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare pc public.promo_codes%rowtype; v_inflight int; v_disc int; v_now timestamptz := public.app_now();
begin
  if p_code is null or btrim(p_code) = '' then return jsonb_build_object('ok', true, 'discount_cents', 0, 'promo_id', null); end if;
  if p_lock then
    select * into pc from public.promo_codes where event_id = p_event and lower(code) = lower(btrim(p_code)) for update;
  else
    select * into pc from public.promo_codes where event_id = p_event and lower(code) = lower(btrim(p_code));
  end if;
  if not found then return jsonb_build_object('ok', false, 'reason', 'unknown'); end if;
  if not pc.is_active then return jsonb_build_object('ok', false, 'reason', 'inactive'); end if;
  if pc.valid_from is not null and v_now < pc.valid_from then return jsonb_build_object('ok', false, 'reason', 'not_started'); end if;
  if pc.valid_to is not null and v_now > pc.valid_to then return jsonb_build_object('ok', false, 'reason', 'expired'); end if;
  if pc.max_uses is not null then
    select count(*) into v_inflight from public.orders o where o.promo_code_id = pc.id and o.status = 'pending'
       and exists (select 1 from public.inventory_hold_items i join public.inventory_holds h on h.id = i.hold_id
                    where i.id = o.hold_item_id and i.status = 'active' and (h.expires_at > v_now or i.protected_until > v_now));
    if pc.used_count + v_inflight >= pc.max_uses then return jsonb_build_object('ok', false, 'reason', 'limit_reached'); end if;
  end if;
  v_disc := case pc.kind when 'percent' then (p_subtotal * pc.value + 50) / 100 else least(pc.value, p_subtotal) end;
  return jsonb_build_object('ok', true, 'discount_cents', v_disc, 'promo_id', pc.id, 'kind', pc.kind, 'value', pc.value);
end
$$;

-- Non-binding preview for the buyer: the same decision, without the lock and without any write.
create or replace function public.promo_preview(p_user uuid, p_hold uuid, p_code text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare hd public.inventory_holds%rowtype; it public.inventory_hold_items%rowtype; tt public.ticket_types%rowtype; v_sub int; q jsonb;
begin
  select * into hd from public.inventory_holds where id = p_hold;
  if not found or hd.user_id <> p_user then perform public.app_error('hold_not_found', 'TS404'); end if;
  select * into it from public.inventory_hold_items where hold_id = p_hold order by id limit 1;
  if not found then perform public.app_error('hold_not_found', 'TS404'); end if;
  select * into tt from public.ticket_types where id = it.ticket_type_id;
  v_sub := tt.price_cents * it.quantity;
  q := public._promo_quote(tt.event_id, p_code, v_sub, false);
  if not (q ->> 'ok')::boolean then return jsonb_build_object('ok', false, 'reason', q ->> 'reason'); end if;
  return jsonb_build_object('ok', true, 'discount_cents', (q ->> 'discount_cents')::int,
    'total_cents', v_sub + public.fee_cents(tt.price_cents) * it.quantity - (q ->> 'discount_cents')::int);
end
$$;

-- Order creation and payment success, patched from their LIVE definitions (the same technique as the Crew migration), with guards that
-- abort the whole migration if a replacement did not apply.
do $patch$
declare d text;
begin
  select pg_get_functiondef(p.oid) into d from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = '_create_order_for_item';
  if position('_promo_quote' in d) = 0 then
    d := replace(d, E'  -- (promo codes: S1, not part of the Must build)\n',
      E'  if p_promo is not null and btrim(p_promo) <> '''' then\n' ||
      E'    v_quote := public._promo_quote(tt.event_id, p_promo, v_sub, true);                                   -- locks the code row (after L1, before L3 work)\n' ||
      E'    if not (v_quote ->> ''ok'')::boolean then perform public.app_error(''promo_'' || (v_quote ->> ''reason''), ''TS422''); end if;\n' ||
      E'    v_disc := (v_quote ->> ''discount_cents'')::int;\n' ||
      E'    v_promo := (v_quote ->> ''promo_id'')::uuid;\n' ||
      E'  end if;\n');
    d := replace(d, E'v_order uuid; v_tier uuid;', E'v_order uuid; v_tier uuid; v_quote jsonb; v_promo uuid;');
    d := replace(d, E'insert into public.orders (user_id, event_id, status, subtotal_cents, fee_cents, discount_cents, total_cents, currency,\n                             source, hold_id, hold_item_id, crew_seat_id, idempotency_key)',
                    E'insert into public.orders (user_id, event_id, status, subtotal_cents, fee_cents, discount_cents, total_cents, currency,\n                             promo_code_id, source, hold_id, hold_item_id, crew_seat_id, idempotency_key)');
    d := replace(d, E'values (p_user, tt.event_id, ''pending'', v_sub, v_fees, v_disc, v_total, ''EUR'', p_source,', E'values (p_user, tt.event_id, ''pending'', v_sub, v_fees, v_disc, v_total, ''EUR'', v_promo, p_source,');
    if position('_promo_quote' in d) = 0 or position('v_promo, p_source' in d) = 0 or position('promo_code_id, source' in d) = 0 or position('v_quote jsonb' in d) = 0 then
      raise exception '_create_order_for_item patch did not apply';
    end if;
    execute d;
  end if;

  select pg_get_functiondef(p.oid) into d from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = '_on_payment_succeeded';
  if position('promo_codes' in d) = 0 then
    d := replace(d, E'  update public.orders set status = ''paid'', paid_at = public.app_now(), note = v_note where id = o.id;\n',
      E'  update public.orders set status = ''paid'', paid_at = public.app_now(), note = v_note where id = o.id;\n' ||
      E'  -- a use of the promo code is counted now, capped so this payment can never fail on the code''s own limit\n' ||
      E'  if o.promo_code_id is not null then\n' ||
      E'    update public.promo_codes set used_count = least(used_count + 1, coalesce(max_uses, used_count + 1)) where id = o.promo_code_id;\n' ||
      E'  end if;\n');
    if position('promo_codes' in d) = 0 then raise exception '_on_payment_succeeded promo patch did not apply'; end if;
    execute d;
  end if;
end
$patch$;

select public.lock_function_privileges();
