-- 0008 fn_orders
-- Order creation (idempotent), payment attempts, in-flight protection, abandoning an order.
-- Decision R-03: a failed PAYMENT does not fail the ORDER. 'failed' is reserved for "the buyer walked away".
-- The client never supplies a price: totals come from ticket_types and fee_cents(), at creation time.

create or replace function public._order_payload(p_order uuid, p_replayed boolean)
returns jsonb
language sql
stable
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'order', jsonb_build_object(
        'id', o.id, 'status', o.status, 'subtotal_cents', o.subtotal_cents, 'fee_cents', o.fee_cents,
        'discount_cents', o.discount_cents, 'total_cents', o.total_cents, 'currency', o.currency, 'note', o.note,
        'hold_id', o.hold_id, 'hold_item_id', o.hold_item_id, 'crew_seat_id', o.crew_seat_id, 'event_id', o.event_id,
        'expires_at', h.expires_at),
    'payment', (select jsonb_build_object('id', p.id, 'provider', p.provider, 'provider_ref', p.provider_ref,
                       'status', p.status, 'attempt_no', p.attempt_no, 'amount_cents', p.amount_cents)
                  from public.payments p where p.order_id = o.id order by p.attempt_no desc limit 1),
    'replayed', p_replayed)
    from public.orders o join public.inventory_holds h on h.id = o.hold_id
   where o.id = p_order
$$;

-- Is this hold item usable for payment right now? (active, and not clock-expired unless protected)
create or replace function public._item_effective(p_item uuid)
returns boolean
language sql
stable
set search_path = public, pg_temp
as $$
  select coalesce(
    (select i.status = 'active' and (h.expires_at > public.app_now() or i.protected_until > public.app_now())
       from public.inventory_hold_items i join public.inventory_holds h on h.id = i.hold_id
      where i.id = p_item), false)
$$;

-- Shared by single-buyer checkout and Crew Plan seat checkout.
create or replace function public._create_order_for_item(
  p_user uuid, p_idem text, p_hold uuid, p_item uuid, p_seat uuid, p_provider text, p_promo text, p_source text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  ex public.orders%rowtype; it public.inventory_hold_items%rowtype; hd public.inventory_holds%rowtype;
  tt public.ticket_types%rowtype; v_price int; v_fee int; v_sub int; v_fees int; v_disc int := 0; v_total int;
  v_order uuid; v_tier uuid;
begin
  if p_idem is null or length(p_idem) not between 8 and 128 then perform public.app_error('idempotency_key_required', 'TS400'); end if;
  if p_provider not in ('mock', 'stripe') then perform public.app_error('bad_provider', 'TS400'); end if;

  -- L0: identical keys serialise here, so 20 simultaneous requests create exactly one order.
  perform pg_advisory_xact_lock(hashtextextended('order:' || p_user::text || ':' || p_idem, 0));
  select * into ex from public.orders where user_id = p_user and idempotency_key = p_idem;
  if found then
    if ex.hold_item_id <> p_item then perform public.app_error('idempotency_key_reused'); end if;
    return public._order_payload(ex.id, true);
  end if;

  select ticket_type_id into v_tier from public.inventory_hold_items where id = p_item;
  if not found then perform public.app_error('hold_not_found', 'TS404'); end if;
  perform public._lock_tiers(array[v_tier]);                                                -- L1

  select * into hd from public.inventory_holds where id = p_hold;
  select * into it from public.inventory_hold_items where id = p_item for update;            -- L3
  if not found or hd.id is null or it.hold_id <> hd.id then perform public.app_error('hold_not_found', 'TS404'); end if;
  -- Ownership: a single-buyer hold belongs to the buyer; seat orders are authorised by the caller (seat owner).
  if p_seat is null and hd.user_id <> p_user then perform public.app_error('hold_not_found', 'TS404'); end if;
  if p_seat is null and hd.crew_plan_id is not null then perform public.app_error('use_plan_checkout'); end if;

  if exists (select 1 from public.orders where hold_item_id = p_item) then
    perform public.app_error('order_exists_for_hold', 'TS409', (select id::text from public.orders where hold_item_id = p_item));
  end if;
  if not public._item_effective(p_item) then perform public.app_error('hold_expired'); end if;

  select * into tt from public.ticket_types where id = v_tier;
  if not tt.is_active then perform public.app_error('tier_off_sale'); end if;

  -- Server-side money. The unit price is copied into the order, so later edits cannot change it.
  v_price := tt.price_cents;
  v_fee   := public.fee_cents(v_price);
  v_sub   := v_price * it.quantity;
  v_fees  := v_fee * it.quantity;
  -- (promo codes: S1, not part of the Must build)
  v_total := v_sub + v_fees - v_disc;
  if v_total <= 0 then perform public.app_error('free_tickets_unsupported', 'TS422'); end if;

  insert into public.orders (user_id, event_id, status, subtotal_cents, fee_cents, discount_cents, total_cents, currency,
                             source, hold_id, hold_item_id, crew_seat_id, idempotency_key)
  values (p_user, tt.event_id, 'pending', v_sub, v_fees, v_disc, v_total, 'EUR', p_source, p_hold, p_item, p_seat, p_idem)
  returning id into v_order;
  insert into public.order_items (order_id, ticket_type_id, quantity, unit_price_cents, unit_fee_cents)
  values (v_order, tt.id, it.quantity, v_price, v_fee);
  insert into public.payments (order_id, attempt_no, provider, status, amount_cents)
  values (v_order, 1, p_provider, 'requires_payment', v_total);

  if p_seat is not null then
    update public.crew_seats set status = 'paying', order_id = v_order, paying_since = public.app_now() where id = p_seat;
  end if;
  return public._order_payload(v_order, false);
end
$$;

create or replace function public.create_order(
  p_user uuid, p_idem text, p_hold uuid, p_provider text, p_promo text default null, p_source text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_item uuid; v_owner uuid;
begin
  select user_id into v_owner from public.inventory_holds where id = p_hold;
  if not found or v_owner <> p_user then perform public.app_error('hold_not_found', 'TS404'); end if;   -- no existence leak
  select id into v_item from public.inventory_hold_items where hold_id = p_hold order by id limit 1;
  if v_item is null then perform public.app_error('hold_not_found', 'TS404'); end if;
  return public._create_order_for_item(p_user, p_idem, p_hold, v_item, null, p_provider, p_promo, p_source);
end
$$;

-- Move a payment to 'processing' and protect its hold item. Caller holds L1..L6 and has validated everything.
create or replace function public._mark_processing(p_payment uuid, p_item uuid, p_secs integer)
returns timestamptz
language plpgsql
set search_path = public, pg_temp
as $$
declare v_until timestamptz;
begin
  update public.payments
     set status = 'processing', started_at = coalesce(started_at, public.app_now())
   where id = p_payment and status = 'requires_payment';
  update public.inventory_hold_items
     set protected_until = greatest(coalesce(protected_until, public.app_now()), public.app_now() + make_interval(secs => p_secs))
   where id = p_item
  returning protected_until into v_until;
  update public.crew_seats set paying_since = coalesce(paying_since, public.app_now()) where hold_item_id = p_item;
  return v_until;
end
$$;

-- begin_payment: called by the client immediately BEFORE confirming with the provider.
-- It marks the attempt as processing and protects the hold item (decision R-08), so the expiry sweep cannot
-- release stock under a payment that is in flight. If it fails, the client must not confirm the payment.
create or replace function public.begin_payment(p_user uuid, p_order uuid, p_payment uuid, p_protect_seconds integer)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare o public.orders%rowtype; p public.payments%rowtype; v_tier uuid; v_until timestamptz; v_latest int;
begin
  select * into o from public.orders where id = p_order;
  if not found or o.user_id <> p_user then perform public.app_error('order_not_found', 'TS404'); end if;
  select ticket_type_id into v_tier from public.inventory_hold_items where id = o.hold_item_id;
  perform public._lock_tiers(array[v_tier]);                                                -- L1
  perform 1 from public.inventory_hold_items where id = o.hold_item_id for update;           -- L3
  select * into o from public.orders where id = p_order for update;                          -- L5 (re-read under lock)
  select * into p from public.payments where id = p_payment and order_id = p_order for update; -- L6
  if not found then perform public.app_error('order_not_found', 'TS404'); end if;

  if o.status = 'paid' then perform public.app_error('already_paid'); end if;
  if o.status <> 'pending' then perform public.app_error('order_not_pending'); end if;
  select max(attempt_no) into v_latest from public.payments where order_id = p_order;
  if p.attempt_no <> v_latest then perform public.app_error('order_not_pending'); end if;      -- only the newest attempt may start

  if p.status = 'processing' then
    select protected_until into v_until from public.inventory_hold_items where id = o.hold_item_id;
    return jsonb_build_object('protected_until', v_until, 'already', true);
  end if;
  if p.status <> 'requires_payment' then perform public.app_error('order_not_pending'); end if;
  if not public._item_effective(o.hold_item_id) then perform public.app_error('hold_expired'); end if;

  v_until := public._mark_processing(p_payment, o.hold_item_id, p_protect_seconds);
  return jsonb_build_object('protected_until', v_until, 'already', false);
end
$$;

-- create_payment_attempt: a new PaymentIntent on the SAME order after a failure (same hold, same price).
create or replace function public.create_payment_attempt(p_user uuid, p_order uuid, p_idem text, p_provider text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare o public.orders%rowtype; last public.payments%rowtype; v_tier uuid; v_new uuid; v_n int;
begin
  if p_idem is null or length(p_idem) not between 8 and 128 then perform public.app_error('idempotency_key_required', 'TS400'); end if;
  if p_provider not in ('mock', 'stripe') then perform public.app_error('bad_provider', 'TS400'); end if;
  perform pg_advisory_xact_lock(hashtextextended('attempt:' || p_order::text || ':' || p_idem, 0));      -- L0

  select * into o from public.orders where id = p_order;
  if not found or o.user_id <> p_user then perform public.app_error('order_not_found', 'TS404'); end if;

  select id into v_new from public.payments where order_id = p_order and idempotency_key = p_idem;
  if found then return public._order_payload(p_order, true); end if;                                    -- replay

  select ticket_type_id into v_tier from public.inventory_hold_items where id = o.hold_item_id;
  perform public._lock_tiers(array[v_tier]);                                                            -- L1
  perform 1 from public.inventory_hold_items where id = o.hold_item_id for update;                       -- L3
  perform 1 from public.crew_seats where hold_item_id = o.hold_item_id for update;                       -- L4
  select * into o from public.orders where id = p_order for update;                                      -- L5

  if o.status = 'paid' then perform public.app_error('already_paid'); end if;
  if o.status <> 'pending' then perform public.app_error('order_not_pending'); end if;
  select * into last from public.payments where order_id = p_order order by attempt_no desc limit 1 for update;  -- L6
  if last.status = 'succeeded' then perform public.app_error('already_paid'); end if;
  if last.status = 'processing' and public._item_effective(o.hold_item_id)
     and (select protected_until from public.inventory_hold_items where id = o.hold_item_id) > public.app_now() then
    perform public.app_error('payment_in_progress');
  end if;
  if not public._item_effective(o.hold_item_id) then perform public.app_error('hold_expired'); end if;

  if last.status in ('requires_payment', 'processing') then
    update public.payments set status = 'failed', failure_code = 'superseded' where id = last.id;
  end if;
  v_n := last.attempt_no + 1;
  insert into public.payments (order_id, attempt_no, idempotency_key, provider, status, amount_cents)
  values (p_order, v_n, p_idem, p_provider, 'requires_payment', o.total_cents);
  update public.inventory_hold_items set protected_until = null where id = o.hold_item_id;
  update public.crew_seats set status = 'paying', paying_since = public.app_now()
   where hold_item_id = o.hold_item_id and status in ('claimed', 'payment_failed');
  return public._order_payload(p_order, false);
end
$$;

-- The provider reference (Stripe PaymentIntent id) is attached after the provider call, outside any transaction.
create or replace function public.set_payment_provider_ref(p_payment uuid, p_ref text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare cur text;
begin
  select provider_ref into cur from public.payments where id = p_payment for update;
  if not found then perform public.app_error('order_not_found', 'TS404'); end if;
  if cur is null then
    update public.payments set provider_ref = p_ref where id = p_payment;
  elsif cur <> p_ref then
    perform public.app_error('idempotency_key_reused');
  end if;
end
$$;

-- fail_order: the buyer abandons checkout. The ONLY way an order becomes 'failed' (decision R-03).
create or replace function public.fail_order(p_user uuid, p_order uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare o public.orders%rowtype; v_tier uuid; v_released boolean;
begin
  select * into o from public.orders where id = p_order;
  if not found or o.user_id <> p_user then perform public.app_error('order_not_found', 'TS404'); end if;
  select ticket_type_id into v_tier from public.inventory_hold_items where id = o.hold_item_id;
  perform public._lock_tiers(array[v_tier]);                                                     -- L1
  select * into o from public.orders where id = p_order;
  if o.status <> 'pending' then perform public.app_error('order_not_pending'); end if;
  v_released := public._release_item(o.hold_item_id, 'user');   -- raises payment_in_progress while a payment is processing
  perform public._refresh_hold_status(o.hold_id);
  return jsonb_build_object('released', v_released);
end
$$;

select public.lock_function_privileges();
