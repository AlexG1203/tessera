-- 0013a studio guards
-- Organizers write events and ticket tiers THROUGH Row Level Security (so a database policy, not just a route handler,
-- stops a viewer). RLS is row-level, so these triggers protect the FIELDS and RULES RLS cannot:
--   * an organizer cannot self-publish, change status, version, or the sold counter;
--   * tier capacity may never exceed min(event capacity, venue capacity) (blueprint rule 9);
--   * price is frozen once tickets were ordered; quantity can never drop below sold + held;
--   * identity fields of a published event are frozen.
-- publish_event() sets `app.publishing = on` for its own transaction: the only way status may change.
-- The service role (server-only SQL functions, seed) is trusted and bypasses the field protections.

create or replace function public._is_trusted_writer()
returns boolean
language sql
stable
as $$
  select current_user in ('postgres', 'service_role', 'supabase_admin')
$$;

create or replace function public.events_guard()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
declare v_has_orders boolean;
begin
  if tg_op = 'INSERT' then
    if not public._is_trusted_writer() then
      if new.status <> 'draft' then raise exception 'status_locked' using errcode = 'TS403'; end if;
      new.is_featured := false;
      new.published_at := null; new.cancelled_at := null; new.version := 1;
    end if;
    return new;
  end if;

  if public._is_trusted_writer() then return new; end if;

  -- Status moves only inside publish_event() (and the S5 cancel function), never by a plain UPDATE.
  if new.status is distinct from old.status and coalesce(current_setting('app.publishing', true), '') <> 'on' then
    raise exception 'status_locked' using errcode = 'TS403';
  end if;
  if new.is_featured is distinct from old.is_featured then raise exception 'field_locked' using errcode = 'TS403', detail = 'is_featured'; end if;
  if new.organization_id is distinct from old.organization_id then raise exception 'field_locked' using errcode = 'TS403', detail = 'organization_id'; end if;
  if new.published_at is distinct from old.published_at or new.cancelled_at is distinct from old.cancelled_at then
    raise exception 'field_locked' using errcode = 'TS403', detail = 'timestamps';
  end if;

  if old.status <> 'draft' then
    if new.slug is distinct from old.slug then raise exception 'field_locked' using errcode = 'TS403', detail = 'slug'; end if;
    select exists (select 1 from public.orders where event_id = old.id) into v_has_orders;
    if v_has_orders and new.venue_id is distinct from old.venue_id then raise exception 'field_locked' using errcode = 'TS403', detail = 'venue_id'; end if;
    if new.capacity is not null and new.capacity < (
         select coalesce(sum(t.quantity_sold + public.tier_held(t.id)), 0) from public.ticket_types t where t.event_id = old.id) then
      raise exception 'capacity_below_sold' using errcode = 'TS422';
    end if;
    -- Moving the dates after sales began needs the caller to confirm (handler sets app.confirm_dates) and is audited.
    if (new.starts_at is distinct from old.starts_at or new.ends_at is distinct from old.ends_at) and v_has_orders then
      if coalesce(current_setting('app.confirm_dates', true), '') <> 'on' then
        raise exception 'date_change_needs_confirmation' using errcode = 'TS422';
      end if;
      insert into public.audit_log (actor_id, action, entity, entity_id, metadata)
      values (auth.uid(), 'event.dates_changed', 'event', old.id,
              jsonb_build_object('from', jsonb_build_array(old.starts_at, old.ends_at), 'to', jsonb_build_array(new.starts_at, new.ends_at)));
    end if;
  end if;
  return new;
end
$$;
create trigger events_guard_ins before insert on public.events for each row execute function public.events_guard();
create trigger events_guard_upd before update on public.events for each row execute function public.events_guard();

-- Capacity is checked against LOCKED event rows with FOR NO KEY UPDATE (never FOR UPDATE, which would deadlock with
-- the foreign-key share locks that holds take on the same event row).
create or replace function public.ticket_types_guard()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
declare ev public.events%rowtype; v_cap int; v_total int; v_ordered boolean; v_venue int;
begin
  if tg_op = 'DELETE' then
    if exists (select 1 from public.order_items where ticket_type_id = old.id)
       or exists (select 1 from public.inventory_hold_items where ticket_type_id = old.id) then
      raise exception 'tier_in_use' using errcode = 'TS409';
    end if;
    return old;
  end if;

  if not public._is_trusted_writer() then
    if tg_op = 'INSERT' then
      new.quantity_sold := 0; new.is_active := true;
    else
      if new.quantity_sold is distinct from old.quantity_sold then raise exception 'field_locked' using errcode = 'TS403', detail = 'quantity_sold'; end if;
      if new.is_active is distinct from old.is_active then raise exception 'field_locked' using errcode = 'TS403', detail = 'is_active'; end if;
      if new.event_id is distinct from old.event_id then raise exception 'field_locked' using errcode = 'TS403', detail = 'event_id'; end if;
    end if;
  end if;

  if tg_op = 'UPDATE' then
    v_ordered := exists (select 1 from public.order_items where ticket_type_id = old.id);
    if v_ordered and new.price_cents is distinct from old.price_cents and not public._is_trusted_writer() then
      raise exception 'price_locked' using errcode = 'TS422';
    end if;
    if new.quantity_total < old.quantity_sold + public.tier_held(old.id) then
      raise exception 'quantity_below_sold' using errcode = 'TS422';
    end if;
  end if;

  -- Capacity rule: sum of ACTIVE tier quantities <= min(event capacity, venue capacity).
  select * into ev from public.events where id = new.event_id for no key update;
  if ev.capacity is not null or ev.venue_id is not null then
    select venues.capacity into v_venue from public.venues where id = ev.venue_id;
    v_cap := least(coalesce(ev.capacity, 2147483647), coalesce(v_venue, 2147483647));
    select coalesce(sum(quantity_total), 0) into v_total from public.ticket_types
     where event_id = new.event_id and is_active and id is distinct from new.id;
    if new.is_active then v_total := v_total + new.quantity_total; end if;
    if v_total > v_cap then
      raise exception 'tiers_exceed_capacity' using errcode = 'TS422', detail = v_total::text || ' > ' || v_cap::text;
    end if;
  end if;
  return new;
end
$$;
create trigger ticket_types_guard_ins before insert on public.ticket_types for each row execute function public.ticket_types_guard();
create trigger ticket_types_guard_upd before update on public.ticket_types for each row execute function public.ticket_types_guard();
create trigger ticket_types_guard_del before delete on public.ticket_types for each row execute function public.ticket_types_guard();

create or replace function public.venues_capacity_guard()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.capacity < old.capacity and exists (
       select 1 from public.events e where e.venue_id = old.id and e.status <> 'draft' and e.capacity > new.capacity) then
    raise exception 'venue_capacity_below_events' using errcode = 'TS422';
  end if;
  return new;
end
$$;
create trigger venues_capacity_guard before update of capacity on public.venues for each row execute function public.venues_capacity_guard();

select public.lock_function_privileges();
