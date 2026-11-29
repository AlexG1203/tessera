-- 0009 fn_payment_events
-- Turns provider payment events into order state. THE correctness core of the money path.
--
--  * Idempotent and atomic: the webhook ledger row and the business effect commit together (decision R-13).
--  * Tickets are created ONLY here (_issue_tickets), only after a provider-confirmed, amount-matching success.
--  * A late success never consumes stock that someone else may already hold: an item past its deadline is
--    released first, then re-reserved under the tier lock if stock exists, otherwise the order is refunded.
-- Lock order: L1 tier -> L2 plan -> L3 item -> L4 seat -> L5 order -> L6 payment (see migration 0007).

create or replace function public._issue_tickets(p_order uuid)
returns void
language plpgsql
set search_path = public, extensions, pg_temp
as $$
declare o public.orders%rowtype; oi public.order_items%rowtype; v_name text; i int; tries int;
begin
  select * into o from public.orders where id = p_order;
  select * into oi from public.order_items where order_id = p_order;
  select display_name into v_name from public.profiles where id = o.user_id;
  for i in 1 .. oi.quantity loop
    tries := 0;
    loop
      begin
        insert into public.tickets (order_item_id, event_id, ticket_type_id, owner_id, attendee_name, code, seq)
        values (oi.id, o.event_id, oi.ticket_type_id, o.user_id, coalesce(v_name, 'Guest'), public.gen_ticket_code(), i)
        on conflict (order_item_id, seq) do nothing;   -- a replay can never add a second set
        exit;
      exception when unique_violation then
        tries := tries + 1;                              -- ticket code collision: try another code
        if tries > 5 then raise; end if;
      end;
    end loop;
  end loop;
end
$$;

-- Queue a refund for a succeeded payment. Idempotent per (payment, reason) while not yet succeeded.
create or replace function public._queue_refund(p_order uuid, p_payment uuid, p_amount integer, p_reason text)
returns uuid
language plpgsql
set search_path = public, pg_temp
as $$
declare v_id uuid;
begin
  insert into public.refunds (order_id, payment_id, amount_cents, reason, status, next_attempt_at)
  values (p_order, p_payment, p_amount, p_reason, 'queued', public.app_now())
  on conflict (payment_id, reason) where status <> 'succeeded' do nothing
  returning id into v_id;
  if v_id is null then
    select id into v_id from public.refunds where payment_id = p_payment and reason = p_reason and status <> 'succeeded' limit 1;
  else
    perform public.audit(null, 'refund.queued', 'refund', v_id, jsonb_build_object('order_id', p_order, 'reason', p_reason, 'amount_cents', p_amount));
  end if;
  return v_id;
end
$$;

create or replace function public._on_payment_succeeded(p_provider text, p_ref text, p_payment_id uuid, p_amount integer)
returns jsonb
language plpgsql
set search_path = public, pg_temp
as $$
declare
  pay public.payments%rowtype; o public.orders%rowtype; it public.inventory_hold_items%rowtype;
  tt public.ticket_types%rowtype; ev public.events%rowtype; v_pid uuid; v_tier uuid; v_plan uuid; v_note text;
  v_avail int; v_status text;
begin
  -- Resolve by plain reads (relationships are immutable), then lock in canonical order and re-read.
  select id into v_pid from public.payments
   where (p_ref is not null and provider = p_provider and provider_ref = p_ref) or (p_payment_id is not null and id = p_payment_id)
   order by (id = p_payment_id) desc nulls last limit 1;
  if v_pid is null then return jsonb_build_object('status', 'retry', 'reason', 'payment_not_found'); end if;
  select order_id into v_pid from public.payments where id = v_pid;           -- reuse var: now the order id
  select * into o from public.orders where id = v_pid;
  select ticket_type_id into v_tier from public.inventory_hold_items where id = o.hold_item_id;
  select p.plan_id into v_plan from public.crew_seats p where p.hold_item_id = o.hold_item_id;

  perform public._lock_tiers(array[v_tier]);                                                        -- L1
  if v_plan is not null then perform 1 from public.crew_plans where id = v_plan for update; end if; -- L2
  select * into it from public.inventory_hold_items where id = o.hold_item_id for update;            -- L3
  perform 1 from public.crew_seats where hold_item_id = o.hold_item_id for update;                   -- L4
  select * into o from public.orders where id = o.id for update;                                     -- L5
  select * into pay from public.payments
   where order_id = o.id and ((p_ref is not null and provider = p_provider and provider_ref = p_ref) or (p_payment_id is not null and id = p_payment_id))
   order by (id = p_payment_id) desc nulls last limit 1 for update;                                   -- L6
  if not found then return jsonb_build_object('status', 'retry', 'reason', 'payment_not_found'); end if;

  if pay.status in ('succeeded', 'refunded') then return jsonb_build_object('status', 'noop'); end if;

  -- An amount that does not match what we asked for is never trusted: no state change, a human must look.
  if p_amount is not null and p_amount <> pay.amount_cents then
    perform public.audit(null, 'payment.amount_mismatch', 'payment', pay.id,
                         jsonb_build_object('expected', pay.amount_cents, 'received', p_amount, 'order_id', o.id));
    return jsonb_build_object('status', 'amount_mismatch');
  end if;

  -- Provider-confirmed success wins, even over a payment we had marked failed (cancel-vs-confirm race).
  update public.payments set status = 'succeeded', failure_code = null where id = pay.id;

  -- The order was already settled by another attempt: this money must go back.
  if o.status in ('paid', 'refund_required', 'refunded', 'partially_refunded', 'cancelled') then
    perform public._queue_refund(o.id, pay.id, pay.amount_cents, 'duplicate_payment');
    return jsonb_build_object('status', 'duplicate_payment');
  end if;

  select * into tt from public.ticket_types where id = v_tier;
  select * into ev from public.events where id = tt.event_id;

  -- A hold that is past its deadline (and unprotected) may already have been given to someone else.
  -- Release it first, so every "after the deadline" success goes through the single re-reserve decision.
  if it.status = 'active' and not public._item_effective(it.id) then
    perform public._release_item(it.id, 'expired');
    perform public._refresh_hold_status(it.hold_id);
    select * into it from public.inventory_hold_items where id = it.id;
    select * into o from public.orders where id = o.id;
  end if;

  if it.status = 'active' then
    -- Normal path: consume exactly this item and sell its tickets.
    update public.inventory_hold_items set status = 'consumed', consumed_at = public.app_now(), protected_until = null where id = it.id;
    update public.ticket_types set quantity_sold = quantity_sold + it.quantity where id = tt.id;
    v_note := null; v_status := 'paid';
  elsif it.status = 'released' then
    -- Late path: re-reserve in this same transaction if the stock still exists.
    v_avail := tt.quantity_total - tt.quantity_sold - public.tier_held(tt.id);
    if tt.is_active and ev.status = 'published' and v_avail >= it.quantity then
      update public.inventory_hold_items set status = 'consumed', consumed_at = public.app_now(), protected_until = null where id = it.id;
      update public.ticket_types set quantity_sold = quantity_sold + it.quantity where id = tt.id;
      v_note := 'late_confirmed'; v_status := 'late_confirmed';
    else
      update public.orders set status = 'refund_required', note = 'late_payment_no_stock' where id = o.id;
      perform public._queue_refund(o.id, pay.id, pay.amount_cents, 'late_payment_no_stock');
      perform public._refresh_hold_status(it.hold_id);
      return jsonb_build_object('status', 'refund_required');
    end if;
  else
    -- Item already consumed but the order is not paid: inconsistent. Refuse loudly; never issue tickets.
    perform public.audit(null, 'payment.inconsistent_state', 'order', o.id, jsonb_build_object('item_status', it.status));
    return jsonb_build_object('status', 'retry', 'reason', 'inconsistent_state');
  end if;

  update public.orders set status = 'paid', paid_at = public.app_now(), note = v_note where id = o.id;
  perform public._issue_tickets(o.id);

  -- Seat: paying/payment_failed/claimed -> paid. A seat released by EXPIRY may be revived by a late success
  -- (blueprint seat table); a removed/declined seat stays as it is.
  update public.crew_seats set status = 'paid', paying_since = null
   where hold_item_id = it.id
     and (status in ('paying', 'payment_failed') or (status = 'released' and it.released_reason = 'expired'));

  perform public._refresh_hold_status(it.hold_id);
  return jsonb_build_object('status', v_status);
end
$$;

create or replace function public._on_payment_failed(p_provider text, p_ref text, p_payment_id uuid, p_failure text)
returns jsonb
language plpgsql
set search_path = public, pg_temp
as $$
declare pay public.payments%rowtype; o public.orders%rowtype; it public.inventory_hold_items%rowtype; hd public.inventory_holds%rowtype;
        v_oid uuid; v_tier uuid; v_plan uuid; v_latest int;
begin
  select order_id into v_oid from public.payments
   where (p_ref is not null and provider = p_provider and provider_ref = p_ref) or (p_payment_id is not null and id = p_payment_id)
   order by (id = p_payment_id) desc nulls last limit 1;
  if v_oid is null then return jsonb_build_object('status', 'retry', 'reason', 'payment_not_found'); end if;
  select * into o from public.orders where id = v_oid;
  select ticket_type_id into v_tier from public.inventory_hold_items where id = o.hold_item_id;
  select plan_id into v_plan from public.crew_seats where hold_item_id = o.hold_item_id;

  perform public._lock_tiers(array[v_tier]);                                                        -- L1
  if v_plan is not null then perform 1 from public.crew_plans where id = v_plan for update; end if; -- L2
  select * into it from public.inventory_hold_items where id = o.hold_item_id for update;            -- L3
  perform 1 from public.crew_seats where hold_item_id = o.hold_item_id for update;                   -- L4
  select * into o from public.orders where id = v_oid for update;                                    -- L5
  select * into pay from public.payments
   where order_id = v_oid and ((p_ref is not null and provider = p_provider and provider_ref = p_ref) or (p_payment_id is not null and id = p_payment_id))
   order by (id = p_payment_id) desc nulls last limit 1 for update;                                   -- L6

  if pay.status in ('succeeded', 'refunded', 'failed') then return jsonb_build_object('status', 'noop'); end if;
  update public.payments set status = 'failed', failure_code = coalesce(p_failure, 'failed') where id = pay.id;

  -- Only the newest attempt may influence the hold/seat; an old attempt failing must not disturb a newer one.
  select max(attempt_no) into v_latest from public.payments where order_id = o.id;
  if pay.attempt_no < v_latest then return jsonb_build_object('status', 'payment_failed', 'superseded', true); end if;

  if o.status = 'pending' and it.status = 'active' then
    update public.inventory_hold_items set protected_until = null where id = it.id;     -- nothing is in flight any more
    select * into hd from public.inventory_holds where id = it.hold_id;
    if hd.expires_at <= public.app_now() then
      perform public._release_item(it.id, 'expired');                                     -- deadline already passed: free the stock
      perform public._refresh_hold_status(it.hold_id);
      return jsonb_build_object('status', 'released_after_failure');
    end if;
    -- The order stays 'pending' (R-03); the hold stays active so the buyer can retry.
    update public.crew_seats set status = 'payment_failed', paying_since = null where hold_item_id = it.id and status = 'paying';
  end if;
  return jsonb_build_object('status', 'payment_failed');
end
$$;

create or replace function public._on_payment_processing(p_provider text, p_ref text, p_payment_id uuid)
returns jsonb
language plpgsql
set search_path = public, pg_temp
as $$
declare v_oid uuid; o public.orders%rowtype; v_tier uuid; pay public.payments%rowtype;
begin
  select order_id into v_oid from public.payments
   where (p_ref is not null and provider = p_provider and provider_ref = p_ref) or (p_payment_id is not null and id = p_payment_id)
   order by (id = p_payment_id) desc nulls last limit 1;
  if v_oid is null then return jsonb_build_object('status', 'retry', 'reason', 'payment_not_found'); end if;
  select * into o from public.orders where id = v_oid;
  select ticket_type_id into v_tier from public.inventory_hold_items where id = o.hold_item_id;
  perform public._lock_tiers(array[v_tier]);                                                        -- L1
  perform 1 from public.inventory_hold_items where id = o.hold_item_id for update;                   -- L3
  select * into pay from public.payments
   where order_id = v_oid and ((p_ref is not null and provider = p_provider and provider_ref = p_ref) or (p_payment_id is not null and id = p_payment_id))
   order by (id = p_payment_id) desc nulls last limit 1 for update;                                   -- L6
  if pay.status <> 'requires_payment' or not public._item_effective(o.hold_item_id) then
    return jsonb_build_object('status', 'noop');     -- too late, or already settled: ignore
  end if;
  perform public._mark_processing(pay.id, o.hold_item_id, 600);
  return jsonb_build_object('status', 'processing');
end
$$;

-- The single entry point for payment events (webhook route, mock provider, reconciliation).
create or replace function public.apply_payment_event(
  p_provider text, p_event_id text, p_type text, p_ref text, p_payment_id uuid,
  p_amount integer, p_failure text, p_summary jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare we public.webhook_events%rowtype; res jsonb;
begin
  insert into public.webhook_events (provider, event_id, type, payload_summary)
  values (p_provider, p_event_id, p_type, coalesce(p_summary, '{}'::jsonb))
  on conflict (provider, event_id) do nothing;
  -- Serialise duplicates of the same event on the ledger row.
  select * into we from public.webhook_events where provider = p_provider and event_id = p_event_id for update;
  -- Handled means PROCESSED: a row without processed_at (a crashed earlier attempt) is processed now.
  if we.processed_at is not null then return jsonb_build_object('status', 'duplicate'); end if;

  res := case p_type
    when 'payment_succeeded'  then public._on_payment_succeeded(p_provider, p_ref, p_payment_id, p_amount)
    when 'payment_failed'     then public._on_payment_failed(p_provider, p_ref, p_payment_id, p_failure)
    when 'payment_canceled'   then public._on_payment_failed(p_provider, p_ref, p_payment_id, 'canceled')
    when 'payment_processing' then public._on_payment_processing(p_provider, p_ref, p_payment_id)
    when 'refund_succeeded'   then public._on_refund_event(p_provider, p_ref, true, null)
    when 'refund_failed'      then public._on_refund_event(p_provider, p_ref, false, p_failure)
    else jsonb_build_object('status', 'ignored')
  end;

  if res ->> 'status' = 'retry' then
    -- Not processable yet (e.g. the payment row is not visible): leave unprocessed so the provider retries.
    update public.webhook_events set error = res ->> 'reason' where provider = p_provider and event_id = p_event_id;
    return res;
  end if;
  update public.webhook_events set processed_at = public.app_now(), result = res ->> 'status', error = null
   where provider = p_provider and event_id = p_event_id;
  return res;
end
$$;

select public.lock_function_privileges();
