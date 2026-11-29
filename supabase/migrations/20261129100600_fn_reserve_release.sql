-- 0007 fn_reserve_release
-- Inventory: reserve, release, expire, availability.
--
-- LOCK ORDER (every function that takes several locks must follow it; deadlocks are prevented by order):
--   L1 ticket_types rows (ascending id)  ->  L2 crew_plans  ->  L3 inventory_hold_items  ->  L4 crew_seats
--   ->  L5 orders  ->  L6 payments  ->  L7 inventory_holds header (updated LAST by _refresh_hold_status).
-- Rule R1: any function that changes holds, items, seats, orders or payments of a hold takes that hold's
-- TIER lock first. Isolation is READ COMMITTED; correctness comes from the explicit row locks.

-- Lock a set of tiers in a deterministic order. Taking an already-held lock again is a no-op.
create or replace function public._lock_tiers(p_ids uuid[])
returns void
language plpgsql
set search_path = public, pg_temp
as $$
begin
  perform 1 from public.ticket_types where id = any (p_ids) order by id for update;
end
$$;

-- Derive the hold header status from its items (called last, so the header is never locked early).
create or replace function public._refresh_hold_status(p_hold uuid)
returns void
language plpgsql
set search_path = public, pg_temp
as $$
declare a int; c int; all_expired boolean;
begin
  select count(*) filter (where status = 'active'),
         count(*) filter (where status = 'consumed'),
         coalesce(bool_and(released_reason = 'expired') filter (where status = 'released'), false)
    into a, c, all_expired
    from public.inventory_hold_items
   where hold_id = p_hold;

  update public.inventory_holds
     set status = case
           when a > 0 and c > 0 then 'partially_consumed'
           when a > 0           then 'active'
           when c > 0           then 'consumed'   -- no item remains active
           when all_expired     then 'expired'
           else 'released' end
   where id = p_hold;
end
$$;

-- Release ONE item. The caller already holds the tier lock (L1) and, for crew holds, the plan lock (L2).
-- Returns true when released, false when skipped (not active, or its payment is protected).
create or replace function public._release_item(p_item uuid, p_reason text)
returns boolean
language plpgsql
set search_path = public, pg_temp
as $$
declare it public.inventory_hold_items%rowtype; v_fail text;
begin
  select * into it from public.inventory_hold_items where id = p_item for update;           -- L3
  if not found or it.status <> 'active' then return false; end if;

  if it.protected_until is not null and it.protected_until > public.app_now() then
    -- A payment is in flight. The user may not cancel it; time-based and system releases must wait.
    if p_reason = 'user' then perform public.app_error('payment_in_progress'); end if;
    return false;
  end if;

  v_fail := case p_reason when 'user' then 'hold_released_by_user' when 'expired' then 'hold_expired' else p_reason end;

  update public.inventory_hold_items
     set status = 'released', released_reason = p_reason, protected_until = null
   where id = p_item;

  if p_reason in ('expired', 'tier_deactivated', 'plan_cancelled', 'event_cancelled') then
    update public.crew_seats set status = 'released', paying_since = null
     where hold_item_id = p_item and status in ('invited', 'claimed', 'paying', 'payment_failed');   -- L4
  elsif p_reason = 'seat_removed' then
    null;  -- the removing function sets the seat to removed/declined itself
  end if;

  -- An order that never got paid: 'failed' when the buyer walked away, 'expired' otherwise (R-03).
  update public.orders
     set status = case when p_reason = 'user' then 'failed' else 'expired' end
   where hold_item_id = p_item and status = 'pending';                                       -- L5

  update public.payments
     set status = 'failed', failure_code = v_fail
   where order_id in (select id from public.orders where hold_item_id = p_item)
     and status in ('requires_payment', 'processing');                                       -- L6
  return true;
end
$$;

-- Availability for an event, computed without locks (display only; reserve_inventory re-checks under lock).
create or replace function public.get_availability(p_event uuid)
returns table (
  ticket_type_id uuid, name text, description text, price_cents integer, fee_cents integer, all_in_cents integer,
  quantity_total integer, quantity_sold integer, held integer, available integer, per_order_max integer,
  on_sale boolean, sold_out boolean, sort integer
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select t.id, t.name, t.description, t.price_cents, public.fee_cents(t.price_cents),
         t.price_cents + public.fee_cents(t.price_cents),
         t.quantity_total, t.quantity_sold, public.tier_held(t.id),
         greatest(t.quantity_total - t.quantity_sold - public.tier_held(t.id), 0),
         least(t.per_order_max, e.max_tickets_per_order),
         (t.is_active and e.status = 'published'
            and public.app_now() between coalesce(t.sale_start_at, e.sales_start_at) and coalesce(t.sale_end_at, e.sales_end_at)),
         (t.is_active and e.status = 'published'
            and public.app_now() between coalesce(t.sale_start_at, e.sales_start_at) and coalesce(t.sale_end_at, e.sales_end_at)
            and greatest(t.quantity_total - t.quantity_sold - public.tier_held(t.id), 0) = 0),
         t.sort
    from public.ticket_types t
    join public.events e on e.id = t.event_id
   where t.event_id = p_event and e.status in ('published', 'completed', 'cancelled')
   order by t.sort, t.name
$$;

-- reserve_inventory: create a single-buyer hold.
-- Replaces the user's previous single-buyer hold for the event. Never touches crew holds.
create or replace function public.reserve_inventory(p_user uuid, p_ticket_type uuid, p_quantity integer, p_ttl_seconds integer)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_event uuid; ev public.events%rowtype; tt public.ticket_types%rowtype;
  v_tiers uuid[]; v_prev record; v_avail int; v_limit int;
  v_hold uuid; v_item uuid; v_exp timestamptz; v_replaced uuid;
begin
  if p_quantity is null or p_quantity < 1 then perform public.app_error('bad_quantity', 'TS400'); end if;
  if p_ttl_seconds is null or p_ttl_seconds < 30 then perform public.app_error('bad_ttl', 'TS400'); end if;

  select event_id into v_event from public.ticket_types where id = p_ticket_type;
  if not found then perform public.app_error('tier_not_found', 'TS404'); end if;

  -- L0: serialise this user's own hold changes for this event (double-click / two tabs).
  perform pg_advisory_xact_lock(hashtextextended('hold:' || p_user::text || ':' || v_event::text, 1));

  -- L1: lock the new tier AND the tiers of the user's previous hold, in id order.
  select coalesce(array_agg(distinct i.ticket_type_id), '{}') into v_tiers
    from public.inventory_holds h
    join public.inventory_hold_items i on i.hold_id = h.id
   where h.user_id = p_user and h.event_id = v_event and h.crew_plan_id is null
     and h.status in ('active', 'partially_consumed') and i.status = 'active';
  v_tiers := array(select distinct x from unnest(v_tiers || p_ticket_type) as x);
  perform public._lock_tiers(v_tiers);

  -- Replace the previous single-buyer hold (a processing payment blocks the replacement).
  for v_prev in
    select h.id from public.inventory_holds h
     where h.user_id = p_user and h.event_id = v_event and h.crew_plan_id is null
       and h.status in ('active', 'partially_consumed')
     order by h.id
  loop
    perform public._release_item(i.id, 'user')
       from public.inventory_hold_items i where i.hold_id = v_prev.id and i.status = 'active' order by i.id;
    perform public._refresh_hold_status(v_prev.id);
    v_replaced := v_prev.id;
  end loop;

  -- Re-read everything UNDER the lock. Never decide on the unlocked read.
  select * into ev from public.events where id = v_event;
  if ev.status <> 'published' then perform public.app_error('event_not_on_sale'); end if;
  select * into tt from public.ticket_types where id = p_ticket_type;
  if not tt.is_active
     or public.app_now() < coalesce(tt.sale_start_at, ev.sales_start_at)
     or public.app_now() > coalesce(tt.sale_end_at, ev.sales_end_at) then
    perform public.app_error('tier_off_sale');
  end if;

  v_limit := least(tt.per_order_max, ev.max_tickets_per_order);
  if p_quantity > v_limit then perform public.app_error('per_order_limit', 'TS409', v_limit::text); end if;

  v_avail := tt.quantity_total - tt.quantity_sold - public.tier_held(tt.id);
  if p_quantity > v_avail then perform public.app_error('sold_out', 'TS409', greatest(v_avail, 0)::text); end if;

  -- Event-wide ceiling across all tiers (defence in depth; the tier-capacity rule also holds at publish time).
  if (select coalesce(sum(t2.quantity_sold + public.tier_held(t2.id)), 0) from public.ticket_types t2 where t2.event_id = v_event) + p_quantity > ev.capacity then
    perform public.app_error('event_full');
  end if;

  v_exp := public.app_now() + make_interval(secs => p_ttl_seconds);
  insert into public.inventory_holds (event_id, user_id, expires_at) values (v_event, p_user, v_exp) returning id into v_hold;
  insert into public.inventory_hold_items (hold_id, ticket_type_id, quantity) values (v_hold, p_ticket_type, p_quantity) returning id into v_item;

  return jsonb_build_object(
    'hold_id', v_hold, 'item_id', v_item, 'expires_at', v_exp, 'quantity', p_quantity,
    'ticket_type_id', p_ticket_type, 'available_after', v_avail - p_quantity, 'replaced_hold_id', v_replaced);
end
$$;

-- release_hold: the buyer gives the tickets back. Idempotent: an unknown or finished hold returns released=false.
create or replace function public.release_hold(p_user uuid, p_hold uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare hd public.inventory_holds%rowtype; v_tiers uuid[]; v_n int := 0; it record;
begin
  select * into hd from public.inventory_holds where id = p_hold;
  if not found or hd.user_id <> p_user then return jsonb_build_object('released', false); end if;   -- 404-equivalent, no existence leak
  if hd.crew_plan_id is not null then perform public.app_error('use_plan_checkout'); end if;

  select array_agg(distinct ticket_type_id) into v_tiers from public.inventory_hold_items where hold_id = p_hold;
  perform public._lock_tiers(v_tiers);                                                               -- L1

  for it in select id from public.inventory_hold_items where hold_id = p_hold and status = 'active' order by id loop
    if public._release_item(it.id, 'user') then v_n := v_n + 1; end if;
  end loop;
  perform public._refresh_hold_status(p_hold);
  return jsonb_build_object('released', v_n > 0, 'items', v_n);
end
$$;

-- expire_hold: release every unprotected active item of ONE hold that has passed its deadline.
-- Protected items (payment in flight) are skipped and revisited by the next sweep.
create or replace function public.expire_hold(p_hold uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare hd public.inventory_holds%rowtype; v_tiers uuid[]; it record; v_rel int := 0; v_skip int := 0;
begin
  select * into hd from public.inventory_holds where id = p_hold;
  if not found or hd.status in ('expired', 'released', 'consumed') or hd.expires_at > public.app_now() then
    return jsonb_build_object('released', 0, 'skipped', 0, 'not_due', true);
  end if;

  select array_agg(distinct ticket_type_id) into v_tiers from public.inventory_hold_items where hold_id = p_hold;
  perform public._lock_tiers(v_tiers);                                                               -- L1
  if hd.crew_plan_id is not null then
    perform 1 from public.crew_plans where id = hd.crew_plan_id for update;                          -- L2
  end if;

  -- Re-check under the locks: an extension or a concurrent sweep may have changed it.
  select * into hd from public.inventory_holds where id = p_hold;
  if hd.status in ('expired', 'released', 'consumed') or hd.expires_at > public.app_now() then
    return jsonb_build_object('released', 0, 'skipped', 0, 'not_due', true);
  end if;

  for it in select id from public.inventory_hold_items where hold_id = p_hold and status = 'active' order by id loop
    if public._release_item(it.id, 'expired') then v_rel := v_rel + 1; else v_skip := v_skip + 1; end if;
  end loop;
  perform public._refresh_hold_status(p_hold);
  return jsonb_build_object('released', v_rel, 'skipped', v_skip);
end
$$;

-- expire_holds: the sweep. One bad hold never blocks the rest (each runs in its own subtransaction).
create or replace function public.expire_holds(p_limit integer default 200)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare h record; v_n int := 0; v_err int := 0; r jsonb;
begin
  for h in
    select id from public.inventory_holds
     where status in ('active', 'partially_consumed') and expires_at <= public.app_now()
     order by expires_at limit p_limit
  loop
    begin
      r := public.expire_hold(h.id);
      v_n := v_n + coalesce((r ->> 'released')::int, 0);
    exception when others then
      v_err := v_err + 1;
      raise warning 'expire_hold % failed: %', h.id, sqlerrm;
    end;
  end loop;
  return jsonb_build_object('released_items', v_n, 'errors', v_err);
end
$$;

select public.lock_function_privileges();
-- Public read-only function: availability of a published event's tiers.
grant execute on function public.get_availability(uuid) to anon, authenticated;
