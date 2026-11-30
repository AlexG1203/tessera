-- 0032 cancel_event (should-have S5, behind FEATURE_CANCEL_EVENT in the app). The one function that cancels an event and gives the money back.
--
-- One transaction, in the project's lock order (tiers L1, plans L2, hold items L3, seats L4, orders L5, payments L6):
--   1. owner or manager only (a member who is not one gets 403, a stranger 404); the version must match; a published event only.
--      Cancelling twice is a no-op that returns the first result (idempotent).
--   2. every tier is locked; every ACTIVE hold item that is not mid-payment is released with reason 'event_cancelled' (crew seats follow,
--      the plans' status is recomputed). A hold item whose payment is in flight keeps its protection: see (5).
--   3. every PAID order of the event: its VALID tickets become 'cancelled' (credential_version + 1, so the old QR dies at once), the order
--      goes paid -> cancelled, and a refund of the FULL payment is queued (reason 'event_cancelled'). A ticket already USED stays used.
--   4. quantity_sold goes DOWN by the tickets cancelled, because invariant I-16 says sold equals valid + used + refunded tickets (a cancelled
--      ticket is not counted). This is the only place that lowers it; refunds on their own never do (decision R-11).
--   5. the event becomes 'cancelled' with cancelled_at. A payment that lands AFTER this finds a cancelled event and is refunded, never ticketed
--      (the patch to _on_payment_succeeded below).
-- Refunds are then sent by the same machinery as every other refund (retry with back-off, needs_manual after the last attempt).
create or replace function public.cancel_event(p_actor uuid, p_event uuid, p_expected_version integer)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  e public.events%rowtype; v_tiers uuid[]; it record; o record; pay public.payments%rowtype;
  v_released int := 0; v_orders int := 0; v_tickets int := 0; v_refunds int := 0; v_n int; v_hold uuid; v_plan uuid;
begin
  select * into e from public.events where id = p_event;
  if not found then perform public.app_error('not_found', 'TS404'); end if;
  if not exists (select 1 from public.organization_members m where m.organization_id = e.organization_id and m.user_id = p_actor) then
    perform public.app_error('not_found', 'TS404');
  end if;
  if not exists (select 1 from public.organization_members m where m.organization_id = e.organization_id and m.user_id = p_actor and m.role in ('owner', 'manager')) then
    perform public.app_error('forbidden', 'TS403');
  end if;

  select array_agg(id order by id) into v_tiers from public.ticket_types where event_id = p_event;
  if v_tiers is not null then perform public._lock_tiers(v_tiers); end if;                              -- L1
  select * into e from public.events where id = p_event for update;
  if e.status = 'cancelled' then
    return jsonb_build_object('ok', true, 'already', true, 'event', jsonb_build_object('id', e.id, 'status', e.status, 'version', e.version));
  end if;
  if e.status <> 'published' then perform public.app_error('event_not_published', 'TS409'); end if;
  if p_expected_version is not null and e.version <> p_expected_version then
    perform public.app_error('version_conflict', 'TS409', e.version::text);
  end if;

  -- plans first (L2), in id order
  perform 1 from public.crew_plans p where p.id in (select h.crew_plan_id from public.inventory_holds h where h.event_id = p_event and h.crew_plan_id is not null) order by p.id for update;

  -- (2) release what is not being paid for right now
  for it in
    select i.id, i.hold_id from public.inventory_hold_items i join public.inventory_holds h on h.id = i.hold_id
     where h.event_id = p_event and i.status = 'active' order by i.id
  loop
    if public._release_item(it.id, 'event_cancelled') then v_released := v_released + 1; end if;
    perform public._refresh_hold_status(it.hold_id);
  end loop;
  for v_plan in select distinct h.crew_plan_id from public.inventory_holds h where h.event_id = p_event and h.crew_plan_id is not null loop
    perform public._refresh_plan_status(v_plan);
  end loop;

  -- (3) every paid order: tickets, order, refund
  for o in select * from public.orders where event_id = p_event and status = 'paid' order by id for update loop                -- L5
    select * into pay from public.payments where order_id = o.id and status = 'succeeded' order by attempt_no desc limit 1 for update;   -- L6
    if not found then continue; end if;                                                                       -- cannot refund what was not paid
    -- cancel exactly the VALID tickets, and count them per tier from what the UPDATE itself returns (never from a guess afterwards)
    with cancelled as (
      update public.tickets t set status = 'cancelled', credential_version = t.credential_version + 1
       where t.status = 'valid' and t.order_item_id in (select id from public.order_items where order_id = o.id)
      returning t.ticket_type_id
    ), per_tier as (
      select ticket_type_id, count(*)::int as n from cancelled group by ticket_type_id
    ), lowered as (
      -- (4) cancelled tickets are not "sold" any more (invariant I-16)
      update public.ticket_types tt set quantity_sold = tt.quantity_sold - pt.n from per_tier pt where tt.id = pt.ticket_type_id
      returning pt.n
    )
    select coalesce(sum(n), 0)::int into v_n from lowered;
    v_tickets := v_tickets + v_n;
    update public.orders set status = 'cancelled', note = 'event_cancelled' where id = o.id;
    perform public._queue_refund(o.id, pay.id, pay.amount_cents, 'event_cancelled');
    v_orders := v_orders + 1; v_refunds := v_refunds + 1;
  end loop;

  -- (5) the event itself
  perform set_config('app.publishing', 'on', true);
  update public.events set status = 'cancelled', cancelled_at = public.app_now() where id = p_event returning * into e;
  perform set_config('app.publishing', 'off', true);

  perform public.audit(p_actor, 'event.cancelled', 'event', e.id, jsonb_build_object('orders', v_orders, 'tickets', v_tickets, 'refunds', v_refunds, 'holds_released', v_released));
  return jsonb_build_object('ok', true, 'already', false, 'orders', v_orders, 'tickets', v_tickets, 'refunds', v_refunds, 'holds_released', v_released,
                            'event', jsonb_build_object('id', e.id, 'status', e.status, 'version', e.version));
end
$$;

-- A payment that arrives for a CANCELLED event is refunded, never ticketed. Patched from the live definition, with a guard that aborts
-- the migration if the replacement did not apply.
do $patch$
declare d text;
begin
  select pg_get_functiondef(p.oid) into d from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = '_on_payment_succeeded';
  if position('event_cancelled' in d) = 0 then
    d := replace(d, E'  if it.status = ''active'' then\n    -- Normal path: consume exactly this item and sell its tickets.\n',
      E'  if ev.status = ''cancelled'' and it.status in (''active'', ''released'') then\n' ||
      E'    -- the event was cancelled while this payment was in flight: give the money back, never issue a ticket\n' ||
      E'    if it.status = ''active'' then update public.inventory_hold_items set status = ''released'', released_reason = ''event_cancelled'', protected_until = null where id = it.id; end if;\n' ||
      E'    update public.orders set status = ''refund_required'', note = ''event_cancelled'' where id = o.id;\n' ||
      E'    perform public._queue_refund(o.id, pay.id, pay.amount_cents, ''event_cancelled'');\n' ||
      E'    perform public._refresh_hold_status(it.hold_id);\n' ||
      E'    if v_plan is not null then perform public._refresh_plan_status(v_plan); end if;\n' ||
      E'    return jsonb_build_object(''status'', ''refund_required'');\n' ||
      E'  end if;\n\n' ||
      E'  if it.status = ''active'' then\n    -- Normal path: consume exactly this item and sell its tickets.\n');
    if position('event_cancelled' in d) = 0 then raise exception '_on_payment_succeeded cancel patch did not apply'; end if;
    execute d;
  end if;
end
$patch$;

select public.lock_function_privileges();
