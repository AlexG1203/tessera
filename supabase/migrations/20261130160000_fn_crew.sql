-- 0023 fn_crew
-- Crew Plans (pillar 7.1): ONE shared hold, ONE item of quantity 1 per seat, one order and payment per seat.
-- The tables, the deferrable circular foreign keys, the lock order and _release_item's crew branches already exist; this adds the
-- functions. Lock order, always: L1 tier rows -> L2 crew_plans -> L3 hold items -> L4 crew_seats -> L5 orders -> L6 payments.
-- All of them are service-role only: the route authenticates the user and passes the verified id.

-- _refresh_plan_status: the plan's state is DERIVED from its seats, recomputed inside every function that changes a seat.
create or replace function public._refresh_plan_status(p_plan uuid)
returns void
language plpgsql
set search_path = public, pg_temp
as $$
declare pl public.crew_plans%rowtype; live int; paid int; inflight int; expired boolean; v_new text;
begin
  select * into pl from public.crew_plans where id = p_plan;
  if not found or pl.status = 'cancelled' then return; end if;
  select count(*) filter (where s.status not in ('removed', 'declined')),
         count(*) filter (where s.status = 'paid'),
         count(*) filter (where s.status = 'paying' and i.status = 'active' and i.protected_until > public.app_now())
    into live, paid, inflight
    from public.crew_seats s join public.inventory_hold_items i on i.id = s.hold_item_id
   where s.plan_id = p_plan;
  expired := pl.expires_at <= public.app_now();
  v_new := case
    when paid > 0 and paid = live                             then 'completed'
    when pl.status = 'open' and (not expired or inflight > 0) then 'open'
    when paid = 0                                             then 'expired'
    else 'partially_completed' end;
  if v_new <> pl.status then update public.crew_plans set status = v_new where id = p_plan; end if;
end
$$;

-- expire_plan_if_due: the lazy-expiry hook (correctness never depends on the scheduler).
create or replace function public.expire_plan_if_due(p_plan uuid)
returns void
language plpgsql
set search_path = public, pg_temp
as $$
declare v_hold uuid; v_exp timestamptz; v_status text;
begin
  select hold_id, expires_at, status into v_hold, v_exp, v_status from public.crew_plans where id = p_plan;
  if not found then return; end if;
  if v_exp <= public.app_now() then perform public.expire_hold(v_hold); end if;   -- expire_hold takes L1 -> L2 and refreshes the plan
  -- a plan that was waiting on a protected payment may now be settled
  if v_status = 'open' then
    perform public._lock_tiers(array(select distinct ticket_type_id from public.crew_seats where plan_id = p_plan));
    perform 1 from public.crew_plans where id = p_plan for update;
    perform public._refresh_plan_status(p_plan);
  end if;
end
$$;

create or replace function public.create_crew_plan(p_host uuid, p_event uuid, p_tier uuid, p_seats integer, p_name text, p_idem text, p_ttl_seconds integer)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  ev public.events%rowtype; tt public.ticket_types%rowtype; ex public.crew_plans%rowtype; v_avail int; v_limit int;
  v_plan uuid := gen_random_uuid(); v_hold uuid := gen_random_uuid(); v_seat uuid; v_item uuid; v_exp timestamptz; v_host_name text;
  v_seats jsonb := '[]'::jsonb; i int;
begin
  if p_idem is null or length(p_idem) not between 8 and 128 then perform public.app_error('idempotency_key_required', 'TS400'); end if;
  if p_seats is null or p_seats not between 2 and 6 then perform public.app_error('bad_seat_count', 'TS400'); end if;
  if p_ttl_seconds is null or p_ttl_seconds < 5 then perform public.app_error('bad_ttl', 'TS400'); end if;

  -- L0: the same host and key serialise, so a double click cannot create two plans
  perform pg_advisory_xact_lock(hashtextextended('plan:' || p_host::text || ':' || p_idem, 0));
  select * into ex from public.crew_plans where host_id = p_host and idempotency_key = p_idem;
  if found then return public._plan_summary(ex.id, true); end if;

  select * into tt from public.ticket_types where id = p_tier and event_id = p_event;
  if not found then perform public.app_error('tier_not_found', 'TS404'); end if;
  perform public._lock_tiers(array[p_tier]);                                                          -- L1
  select * into ev from public.events where id = p_event;
  select * into tt from public.ticket_types where id = p_tier;                                         -- re-read under the lock

  if ev.status <> 'published' then perform public.app_error('event_not_on_sale'); end if;
  if not tt.is_active or public.app_now() < coalesce(tt.sale_start_at, ev.sales_start_at) or public.app_now() > coalesce(tt.sale_end_at, ev.sales_end_at) then
    perform public.app_error('tier_off_sale');
  end if;
  v_limit := least(6, tt.per_order_max, ev.max_tickets_per_order);
  if p_seats > v_limit then perform public.app_error('bad_seat_count', 'TS400', v_limit::text); end if;

  -- one open plan per host per event
  select * into ex from public.crew_plans where host_id = p_host and event_id = p_event and status = 'open' and expires_at > public.app_now() limit 1;
  if found then perform public.app_error('plan_exists', 'TS409', ex.id::text); end if;

  v_avail := tt.quantity_total - tt.quantity_sold - public.tier_held(tt.id);
  if p_seats > v_avail then perform public.app_error('sold_out', 'TS409', greatest(v_avail, 0)::text); end if;
  if (select coalesce(sum(t2.quantity_sold + public.tier_held(t2.id)), 0) from public.ticket_types t2 where t2.event_id = p_event) + p_seats > ev.capacity then
    perform public.app_error('event_full');
  end if;

  select display_name into v_host_name from public.profiles where id = p_host;
  v_exp := public.app_now() + make_interval(secs => p_ttl_seconds);
  -- client-generated ids: the circular foreign keys (hold <-> plan, item <-> seat) are deferred and validate at COMMIT
  insert into public.inventory_holds (id, event_id, user_id, crew_plan_id, expires_at) values (v_hold, p_event, p_host, v_plan, v_exp);
  insert into public.crew_plans (id, event_id, host_id, name, status, hold_id, expires_at, idempotency_key)
  values (v_plan, p_event, p_host, coalesce(nullif(btrim(p_name), ''), 'My crew'), 'open', v_hold, v_exp, p_idem);
  for i in 1..p_seats loop
    v_seat := gen_random_uuid(); v_item := gen_random_uuid();
    insert into public.inventory_hold_items (id, hold_id, ticket_type_id, crew_seat_id, quantity) values (v_item, v_hold, p_tier, v_seat, 1);
    insert into public.crew_seats (id, plan_id, seat_no, ticket_type_id, user_id, display_name, status, hold_item_id)
    values (v_seat, v_plan, i, p_tier, case when i = 1 then p_host end, case when i = 1 then v_host_name end,
            case when i = 1 then 'claimed' else 'invited' end, v_item);
  end loop;
  return public._plan_summary(v_plan, false) || jsonb_build_object('available_after', v_avail - p_seats);
end
$$;

-- compact plan summary used by create/replay (the full public read model is get_plan_view)
create or replace function public._plan_summary(p_plan uuid, p_replayed boolean)
returns jsonb
language sql
stable
set search_path = public, pg_temp
as $$
  select jsonb_build_object('plan_id', p.id, 'hold_id', p.hold_id, 'expires_at', p.expires_at, 'replayed', p_replayed,
           'seats', (select jsonb_agg(jsonb_build_object('id', s.id, 'seat_no', s.seat_no, 'status', s.status) order by s.seat_no) from public.crew_seats s where s.plan_id = p.id))
    from public.crew_plans p where p.id = p_plan
$$;

create or replace function public.claim_seat(p_user uuid, p_plan uuid, p_seat uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare pl public.crew_plans%rowtype; s public.crew_seats%rowtype; v_name text;
begin
  select * into pl from public.crew_plans where id = p_plan;
  if not found then perform public.app_error('not_found', 'TS404'); end if;
  perform public.expire_plan_if_due(p_plan);                                                          -- lazy expiry (takes L1 -> L2 itself)
  perform public._lock_tiers(array(select distinct ticket_type_id from public.crew_seats where plan_id = p_plan));   -- L1
  select * into pl from public.crew_plans where id = p_plan for update;                              -- L2
  if pl.status <> 'open' or pl.expires_at <= public.app_now() then perform public.app_error('plan_not_open', 'TS409'); end if;

  select * into s from public.crew_seats where id = p_seat and plan_id = p_plan for update;           -- L4
  if not found then perform public.app_error('not_found', 'TS404'); end if;
  if s.user_id = p_user and s.status in ('claimed', 'paying', 'paid', 'payment_failed') then            -- already mine: idempotent
    return jsonb_build_object('seat', jsonb_build_object('id', s.id, 'seat_no', s.seat_no, 'status', s.status), 'already', true);
  end if;
  if s.status <> 'invited' then perform public.app_error('seat_taken', 'TS409'); end if;
  if exists (select 1 from public.crew_seats where plan_id = p_plan and user_id = p_user and status in ('claimed', 'paying', 'paid', 'payment_failed')) then
    perform public.app_error('already_in_plan', 'TS409');
  end if;

  select display_name into v_name from public.profiles where id = p_user;
  update public.crew_seats set user_id = p_user, display_name = v_name, status = 'claimed' where id = p_seat;
  return jsonb_build_object('seat', jsonb_build_object('id', s.id, 'seat_no', s.seat_no, 'status', 'claimed'), 'already', false);
end
$$;

create or replace function public.create_seat_order(p_user uuid, p_idem text, p_plan uuid, p_seat uuid, p_provider text, p_source text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare pl public.crew_plans%rowtype; s public.crew_seats%rowtype; v_hold uuid; v_last public.payments%rowtype; v_res jsonb;
begin
  if p_idem is null or length(p_idem) not between 8 and 128 then perform public.app_error('idempotency_key_required', 'TS400'); end if;
  select * into pl from public.crew_plans where id = p_plan;
  if not found then perform public.app_error('not_found', 'TS404'); end if;
  perform public.expire_plan_if_due(p_plan);
  select * into s from public.crew_seats where id = p_seat and plan_id = p_plan;
  if not found or s.user_id is distinct from p_user then perform public.app_error('not_found', 'TS404'); end if;   -- someone else's seat looks missing
  select * into pl from public.crew_plans where id = p_plan;
  if pl.status <> 'open' then perform public.app_error('plan_not_open', 'TS409'); end if;
  v_hold := pl.hold_id;

  -- the same key replays whatever it created before
  if s.order_id is not null then
    select * into v_last from public.payments where order_id = s.order_id order by attempt_no desc limit 1;
    if v_last.idempotency_key = p_idem or (v_last.attempt_no = 1 and exists (select 1 from public.orders where id = s.order_id and idempotency_key = p_idem)) then
      return public._order_payload(s.order_id, true);
    end if;
  end if;

  if s.status = 'claimed' and s.order_id is null then
    return public._create_order_for_item(p_user, p_idem, v_hold, s.hold_item_id, p_seat, p_provider, null, p_source);
  elsif s.status = 'payment_failed' and s.order_id is not null then
    v_res := public.create_payment_attempt(p_user, s.order_id, p_idem, p_provider);       -- the seat goes back to paying inside it
    return v_res;
  elsif s.status = 'paying' then
    perform public.app_error('seat_busy', 'TS409');
  end if;
  perform public.app_error('seat_not_payable', 'TS409');
  return null;
end
$$;

create or replace function public.extend_crew_plan(p_host uuid, p_plan uuid, p_seconds integer)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare pl public.crew_plans%rowtype; v_exp timestamptz;
begin
  select * into pl from public.crew_plans where id = p_plan;
  if not found or pl.host_id <> p_host then perform public.app_error('not_found', 'TS404'); end if;
  perform public._lock_tiers(array(select distinct ticket_type_id from public.crew_seats where plan_id = p_plan));   -- L1
  select * into pl from public.crew_plans where id = p_plan for update;                              -- L2
  if pl.status <> 'open' or pl.expires_at <= public.app_now() then perform public.app_error('plan_not_open', 'TS409'); end if;
  if pl.extended then perform public.app_error('plan_already_extended', 'TS409'); end if;
  v_exp := pl.expires_at + make_interval(secs => p_seconds);
  update public.inventory_holds set expires_at = v_exp where id = pl.hold_id;                          -- hold and plan always agree (I-14)
  update public.crew_plans set expires_at = v_exp, extended = true where id = p_plan;
  return jsonb_build_object('expires_at', v_exp, 'extended', true);
end
$$;

create or replace function public.cancel_crew_plan(p_host uuid, p_plan uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare pl public.crew_plans%rowtype; it record; v_rel int := 0; v_kept int := 0;
begin
  select * into pl from public.crew_plans where id = p_plan;
  if not found or pl.host_id <> p_host then perform public.app_error('not_found', 'TS404'); end if;
  if pl.status = 'cancelled' then return jsonb_build_object('status', 'cancelled', 'released_seats', 0, 'kept_paid_seats', 0); end if;   -- idempotent
  perform public._lock_tiers(array(select distinct ticket_type_id from public.crew_seats where plan_id = p_plan));   -- L1
  select * into pl from public.crew_plans where id = p_plan for update;                              -- L2
  if pl.status <> 'open' then perform public.app_error('plan_not_open', 'TS409'); end if;

  for it in select i.id from public.inventory_hold_items i join public.crew_seats s on s.hold_item_id = i.id where s.plan_id = p_plan and i.status = 'active' order by i.id loop
    if public._release_item(it.id, 'plan_cancelled') then v_rel := v_rel + 1; end if;          -- a protected (paying) item is skipped and may still pay
  end loop;
  select count(*) into v_kept from public.crew_seats where plan_id = p_plan and status = 'paid';
  update public.crew_plans set status = 'cancelled' where id = p_plan;
  perform public._refresh_hold_status(pl.hold_id);
  perform public.audit(p_host, 'crew.plan_cancelled', 'crew_plan', p_plan, jsonb_build_object('released', v_rel, 'kept_paid', v_kept));
  return jsonb_build_object('status', 'cancelled', 'released_seats', v_rel, 'kept_paid_seats', v_kept);
end
$$;

-- leave_seat (the member) and remove_seat (the host): the seat is given back and never re-offered (R-23)
create or replace function public._give_back_seat(p_plan uuid, p_seat uuid, p_new_status text)
returns void
language plpgsql
set search_path = public, pg_temp
as $$
declare s public.crew_seats%rowtype; pl public.crew_plans%rowtype;
begin
  perform public._lock_tiers(array(select distinct ticket_type_id from public.crew_seats where plan_id = p_plan));   -- L1
  select * into pl from public.crew_plans where id = p_plan for update;                              -- L2
  if pl.status <> 'open' then perform public.app_error('plan_not_open', 'TS409'); end if;
  select * into s from public.crew_seats where id = p_seat and plan_id = p_plan for update;           -- L4
  if s.status in ('paying', 'paid') then perform public.app_error('seat_not_removable', 'TS409'); end if;
  if s.status not in ('invited', 'claimed', 'payment_failed') then perform public.app_error('seat_not_removable', 'TS409'); end if;
  perform public._release_item(s.hold_item_id, 'seat_removed');
  update public.crew_seats set status = p_new_status, paying_since = null where id = p_seat;
  perform public._refresh_hold_status(pl.hold_id);
  perform public._refresh_plan_status(p_plan);
end
$$;

create or replace function public.leave_seat(p_user uuid, p_plan uuid, p_seat uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare s public.crew_seats%rowtype;
begin
  select * into s from public.crew_seats where id = p_seat and plan_id = p_plan;
  if not found or s.user_id is distinct from p_user then perform public.app_error('not_found', 'TS404'); end if;
  if exists (select 1 from public.crew_plans where id = p_plan and host_id = p_user) and s.seat_no = 1 then perform public.app_error('host_cannot_leave', 'TS409'); end if;
  perform public._give_back_seat(p_plan, p_seat, 'declined');
  return jsonb_build_object('status', 'declined');
end
$$;

create or replace function public.remove_seat(p_host uuid, p_plan uuid, p_seat uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare s public.crew_seats%rowtype;
begin
  if not exists (select 1 from public.crew_plans where id = p_plan and host_id = p_host) then perform public.app_error('not_found', 'TS404'); end if;
  select * into s from public.crew_seats where id = p_seat and plan_id = p_plan;
  if not found then perform public.app_error('not_found', 'TS404'); end if;
  if s.seat_no = 1 then perform public.app_error('host_cannot_leave', 'TS409'); end if;
  perform public._give_back_seat(p_plan, p_seat, 'removed');
  return jsonb_build_object('status', 'removed');
end
$$;

-- get_plan_view: PUBLIC fields only (no user ids, emails or other people's order ids). The plan id in the link is the capability.
create or replace function public.get_plan_view(p_plan uuid, p_viewer uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare pl public.crew_plans%rowtype; ev public.events%rowtype; tt public.ticket_types%rowtype; v_host text; v_seats jsonb; v_mine jsonb := null; m public.crew_seats%rowtype;
begin
  select * into pl from public.crew_plans where id = p_plan;
  if not found then perform public.app_error('not_found', 'TS404'); end if;
  perform public.expire_plan_if_due(p_plan);
  select * into pl from public.crew_plans where id = p_plan;
  select * into ev from public.events where id = pl.event_id;
  select * into tt from public.ticket_types where id = (select ticket_type_id from public.crew_seats where plan_id = p_plan limit 1);
  select public.short_name(display_name) into v_host from public.profiles where id = pl.host_id;

  select coalesce(jsonb_agg(jsonb_build_object(
      'id', s.id, 'seat_no', s.seat_no, 'status', s.status, 'display_name', case when s.display_name is null then null else public.short_name(s.display_name) end,
      'is_mine', p_viewer is not null and s.user_id = p_viewer, 'is_host', s.user_id = pl.host_id) order by s.seat_no), '[]'::jsonb) into v_seats
    from public.crew_seats s where s.plan_id = p_plan;

  if p_viewer is not null then
    select * into m from public.crew_seats where plan_id = p_plan and user_id = p_viewer and status in ('claimed', 'paying', 'paid', 'payment_failed') limit 1;
    if found then
      v_mine := jsonb_build_object('seat_id', m.id, 'status', m.status, 'order_id', m.order_id,
                                   'can_pay', pl.status = 'open' and m.status in ('claimed', 'payment_failed'));
    end if;
  end if;

  return jsonb_build_object(
    'plan', jsonb_build_object('id', pl.id, 'name', pl.name, 'status', pl.status, 'expires_at', pl.expires_at, 'extended', pl.extended, 'host', v_host,
                               'is_host', p_viewer is not null and p_viewer = pl.host_id,
                               'can_extend', p_viewer is not null and p_viewer = pl.host_id and pl.status = 'open' and not pl.extended and pl.expires_at > public.app_now(),
                               'can_cancel', p_viewer is not null and p_viewer = pl.host_id and pl.status = 'open'),
    'event', jsonb_build_object('slug', ev.slug, 'title', ev.title, 'starts_at', ev.starts_at, 'ends_at', ev.ends_at, 'event_status', ev.status),
    'tier', jsonb_build_object('id', tt.id, 'name', tt.name, 'all_in_cents', tt.price_cents + public.fee_cents(tt.price_cents)),
    'seats', v_seats, 'my_seat', v_mine, 'server_now', public.app_now());
end
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- The functions that CHANGE a seat from outside this file must also refresh the plan, or a plan would stay "open" forever.
-- Patched from the live definitions with one added statement each, so nothing else about them can drift.
-- ---------------------------------------------------------------------------------------------------------------------
do $patch$
declare d text; r record;
begin
  -- expire_hold: after the items are released, recompute the plan (the plan is already locked L2 above)
  select pg_get_functiondef(p.oid) into d from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'expire_hold';
  if position('_refresh_plan_status' in d) = 0 then
    d := replace(d, E'perform public._refresh_hold_status(p_hold);\n  return jsonb_build_object(''released'', v_rel, ''skipped'', v_skip);',
                    E'perform public._refresh_hold_status(p_hold);\n  if hd.crew_plan_id is not null then perform public._refresh_plan_status(hd.crew_plan_id); end if;\n  return jsonb_build_object(''released'', v_rel, ''skipped'', v_skip);');
    if position('_refresh_plan_status' in d) = 0 then raise exception 'expire_hold patch did not apply'; end if;
    execute d;
  end if;

  -- _on_payment_succeeded: the success path ends with _refresh_hold_status(it.hold_id) then return v_status
  select pg_get_functiondef(p.oid) into d from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = '_on_payment_succeeded';
  if position('_refresh_plan_status' in d) = 0 then
    d := replace(d, E'perform public._refresh_hold_status(it.hold_id);\n  return jsonb_build_object(''status'', v_status);',
                    E'perform public._refresh_hold_status(it.hold_id);\n  if v_plan is not null then perform public._refresh_plan_status(v_plan); end if;\n  return jsonb_build_object(''status'', v_status);');
    d := replace(d, E'perform public._refresh_hold_status(it.hold_id);\n      return jsonb_build_object(''status'', ''refund_required'');',
                    E'perform public._refresh_hold_status(it.hold_id);\n      if v_plan is not null then perform public._refresh_plan_status(v_plan); end if;\n      return jsonb_build_object(''status'', ''refund_required'');');
    if position('_refresh_plan_status' in d) = 0 then raise exception '_on_payment_succeeded patch did not apply'; end if;
    execute d;
  end if;

  -- _on_payment_failed: the released_after_failure branch changes seats; refresh the plan there too
  select pg_get_functiondef(p.oid) into d from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = '_on_payment_failed';
  if position('_refresh_plan_status' in d) = 0 then
    d := replace(d, E'perform public._refresh_hold_status(it.hold_id);\n      return jsonb_build_object(''status'', ''released_after_failure'');',
                    E'perform public._refresh_hold_status(it.hold_id);\n      if v_plan is not null then perform public._refresh_plan_status(v_plan); end if;\n      return jsonb_build_object(''status'', ''released_after_failure'');');
    if position('_refresh_plan_status' in d) = 0 then raise exception '_on_payment_failed patch did not apply'; end if;
    execute d;
  end if;
end
$patch$;

select public.lock_function_privileges();
