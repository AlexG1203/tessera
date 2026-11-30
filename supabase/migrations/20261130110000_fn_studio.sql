-- 0017 fn_studio
-- Publishing (one source of blockers, mirrored 1:1 in lib/domain/publish-checklist.ts and proven equal by a parity test)
-- and the organizer read models. Everything here is service-role only: the route handler authenticates the user and passes
-- the verified id, and each function checks the user's membership itself.

-- _publish_blockers: every reason this event cannot go live, with the wizard step that fixes it. Empty = publishable.
create or replace function public._publish_blockers(p_event uuid)
returns table (code text, message text, field text, step integer)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  e public.events%rowtype; v public.venues%rowtype; v_active int; v_sum int; v_cap int; v_now timestamptz := public.app_now();
begin
  select * into e from public.events where id = p_event;
  if not found then return; end if;
  if e.venue_id is not null then select * into v from public.venues where id = e.venue_id; end if;

  -- step 1: basics
  if e.title is null or length(btrim(e.title)) not between 3 and 120 then
    return query select 'title_invalid', 'Give the event a title of 3 to 120 characters.', 'title', 1;
  elsif btrim(e.title) = 'Untitled event' then
    return query select 'title_placeholder', 'Give the event a title.', 'title', 1;
  end if;
  if e.summary is null or length(btrim(e.summary)) = 0 then return query select 'summary_missing', 'Add a one-line summary.', 'summary', 1; end if;
  if e.category is null then return query select 'category_missing', 'Choose a category.', 'category', 1; end if;
  -- step 2: story
  if e.description is null or length(btrim(e.description)) = 0 then return query select 'description_missing', 'Add a description.', 'description', 2; end if;
  -- step 3: venue
  if e.venue_id is null then return query select 'venue_missing', 'Choose a venue.', 'venue_id', 3; end if;
  -- step 4: schedule
  if e.starts_at is null or e.ends_at is null then
    return query select 'dates_missing', 'Set when the event starts and ends.', 'starts_at', 4;
  else
    if e.ends_at <= e.starts_at or (e.doors_at is not null and e.doors_at > e.starts_at) then
      return query select 'dates_invalid', 'The event must end after it starts, and doors must open before it starts.', 'ends_at', 4;
    end if;
    if e.starts_at <= v_now then return query select 'starts_in_past', 'The event must start in the future.', 'starts_at', 4; end if;
    if e.sales_start_at is not null and e.sales_end_at is not null and e.sales_start_at >= e.sales_end_at then
      return query select 'sales_window_invalid', 'Ticket sales must open before they close.', 'sales_start_at', 4;
    end if;
    if e.sales_end_at is not null and e.sales_end_at > e.starts_at then
      return query select 'sales_end_after_start', 'Ticket sales must end before the event starts.', 'sales_end_at', 4;
    end if;
  end if;
  -- step 5: tickets
  if e.capacity is null or e.capacity <= 0 then
    return query select 'capacity_missing', 'Set the event capacity.', 'capacity', 5;
  elsif v.id is not null and e.capacity > v.capacity then
    return query select 'capacity_exceeds_venue', format('Event capacity %s exceeds venue capacity %s.', e.capacity, v.capacity), 'capacity', 5;
  end if;

  select count(*), coalesce(sum(t.quantity_total), 0) into v_active, v_sum from public.ticket_types t where t.event_id = e.id and t.is_active;
  if v_active = 0 then
    return query select 'no_active_tiers', 'Add at least one ticket type.', 'tiers', 5;
  else
    if exists (select 1 from public.ticket_types t where t.event_id = e.id and t.is_active and t.price_cents <= 0) then
      return query select 'tier_price_invalid', 'Every ticket type needs a price above zero.', 'tiers', 5;
    end if;
    if exists (select 1 from public.ticket_types t where t.event_id = e.id and t.is_active and t.quantity_total <= 0) then
      return query select 'tier_quantity_invalid', 'Every ticket type needs a quantity above zero.', 'tiers', 5;
    end if;
    v_cap := least(coalesce(e.capacity, 2147483647), coalesce(v.capacity, 2147483647));
    if v_sum > v_cap then
      return query select 'tiers_exceed_capacity',
        format('Tiers total %s; %s capacity is %s.', v_sum, case when coalesce(v.capacity, 2147483647) <= coalesce(e.capacity, 2147483647) then 'venue' else 'event' end, v_cap), 'tiers', 5;
    end if;
    if exists (select 1 from public.ticket_types t where t.event_id = e.id and t.is_active
                 and ((t.sale_start_at is not null and e.sales_start_at is not null and t.sale_start_at < e.sales_start_at)
                   or (t.sale_end_at is not null and e.sales_end_at is not null and t.sale_end_at > e.sales_end_at)
                   or (t.sale_end_at is not null and e.starts_at is not null and t.sale_end_at > e.starts_at))) then
      return query select 'tier_window_invalid', 'A ticket type is on sale outside the event''s sales window.', 'tiers', 5;
    end if;
  end if;
end
$$;

-- publish_event: the only door from draft to published. Owner or manager; version-checked; idempotent.
create or replace function public.publish_event(p_actor uuid, p_event uuid, p_expected_version integer)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare e public.events%rowtype; v_blockers jsonb;
begin
  select * into e from public.events where id = p_event;
  if not found then perform public.app_error('not_found', 'TS404'); end if;
  if not exists (select 1 from public.organization_members m where m.organization_id = e.organization_id and m.user_id = p_actor) then
    perform public.app_error('not_found', 'TS404');                                        -- another organization's event looks missing
  end if;
  if not exists (select 1 from public.organization_members m where m.organization_id = e.organization_id and m.user_id = p_actor and m.role in ('owner', 'manager')) then
    perform public.app_error('forbidden', 'TS403');
  end if;

  select * into e from public.events where id = p_event for update;
  if e.status = 'published' then return jsonb_build_object('ok', true, 'event', jsonb_build_object('id', e.id, 'slug', e.slug, 'status', e.status, 'version', e.version)); end if;
  if e.status <> 'draft' then perform public.app_error('event_not_draft', 'TS409'); end if;
  if p_expected_version is not null and e.version <> p_expected_version then
    perform public.app_error('version_conflict', 'TS409', e.version::text);
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('code', b.code, 'message', b.message, 'field', b.field, 'step', b.step) order by b.step, b.code), '[]'::jsonb)
    into v_blockers from public._publish_blockers(p_event) b;
  if jsonb_array_length(v_blockers) > 0 then return jsonb_build_object('ok', false, 'blockers', v_blockers); end if;

  perform set_config('app.publishing', 'on', true);
  update public.events set status = 'published', published_at = public.app_now() where id = p_event returning * into e;
  perform set_config('app.publishing', 'off', true);
  perform public.audit(p_actor, 'event.published', 'event', e.id, jsonb_build_object('slug', e.slug));
  return jsonb_build_object('ok', true, 'event', jsonb_build_object('id', e.id, 'slug', e.slug, 'status', e.status, 'version', e.version));
end
$$;

-- Membership gate shared by the read models: any role, else the same "not found" as a missing organization.
create or replace function public._require_member(p_user uuid, p_org uuid)
returns text
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare v_role text;
begin
  select role into v_role from public.organization_members where organization_id = p_org and user_id = p_user;
  if v_role is null then perform public.app_error('not_found', 'TS404'); end if;
  return v_role;
end
$$;

-- studio_overview: KPIs, eight weekly buckets, and the pace of the featured event. Plain arithmetic, no forecast (R-22).
create or replace function public.studio_overview(p_user uuid, p_org uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_now timestamptz := public.app_now(); v_week0 date; v_rev bigint; v_tix bigint; v_orders bigint; v_prev_rev bigint; v_8w_rev bigint;
  v_sales jsonb; v_pace jsonb; f public.events%rowtype; v_sold int; v_cap int; v_target numeric; v_frac numeric; v_state text;
begin
  perform public._require_member(p_user, p_org);
  v_week0 := (date_trunc('week', v_now at time zone 'Europe/Bucharest'))::date;

  -- revenue: orders paid or partly refunded, minus refunds that actually went out
  select coalesce(sum(o.total_cents), 0), count(*) into v_rev, v_orders
    from public.orders o join public.events e on e.id = o.event_id
   where e.organization_id = p_org and o.status in ('paid', 'partially_refunded', 'refund_required', 'refunded');
  v_rev := v_rev - coalesce((select sum(r.amount_cents) from public.refunds r join public.orders o on o.id = r.order_id join public.events e on e.id = o.event_id
                              where e.organization_id = p_org and r.status = 'succeeded'), 0);
  select count(*) into v_orders from public.orders o join public.events e on e.id = o.event_id where e.organization_id = p_org and o.status in ('paid', 'partially_refunded');
  select count(*) into v_tix from public.tickets t join public.events e on e.id = t.event_id where e.organization_id = p_org and t.status in ('valid', 'used');

  select coalesce(sum(o.total_cents), 0) into v_8w_rev from public.orders o join public.events e on e.id = o.event_id
   where e.organization_id = p_org and o.status in ('paid', 'partially_refunded') and o.paid_at >= (v_week0 - 49)::timestamp at time zone 'Europe/Bucharest';
  select coalesce(sum(o.total_cents), 0) into v_prev_rev from public.orders o join public.events e on e.id = o.event_id
   where e.organization_id = p_org and o.status in ('paid', 'partially_refunded')
     and o.paid_at >= (v_week0 - 105)::timestamp at time zone 'Europe/Bucharest' and o.paid_at < (v_week0 - 49)::timestamp at time zone 'Europe/Bucharest';

  select jsonb_agg(jsonb_build_object('week_start', w.d, 'revenue_cents', coalesce(s.rev, 0), 'tickets', coalesce(s.tix, 0)) order by w.d) into v_sales
    from (select (v_week0 - 7 * g)::date as d from generate_series(0, 7) g) w
    left join lateral (
      select sum(o.total_cents) filter (where o.status in ('paid', 'partially_refunded'))::bigint as rev,
             (select count(*) from public.tickets t join public.order_items oi on oi.id = t.order_item_id join public.orders o2 on o2.id = oi.order_id
               join public.events e2 on e2.id = o2.event_id
               where e2.organization_id = p_org and t.status in ('valid', 'used')
                 and o2.paid_at >= w.d::timestamp at time zone 'Europe/Bucharest' and o2.paid_at < (w.d + 7)::timestamp at time zone 'Europe/Bucharest')::bigint as tix
        from public.orders o join public.events e on e.id = o.event_id
       where e.organization_id = p_org and o.paid_at >= w.d::timestamp at time zone 'Europe/Bucharest' and o.paid_at < (w.d + 7)::timestamp at time zone 'Europe/Bucharest') s on true;

  -- the featured event: the organization's published event that starts soonest
  select * into f from public.events where organization_id = p_org and status = 'published' and ends_at > v_now order by starts_at limit 1;
  if found then
    select coalesce(sum(t.quantity_sold), 0)::int, coalesce(sum(t.quantity_total) filter (where t.is_active), 0)::int into v_sold, v_cap
      from public.ticket_types t where t.event_id = f.id;
    v_frac := case when f.sales_start_at is null or f.sales_end_at is null or f.sales_end_at <= f.sales_start_at then 1
                   else greatest(0, least(1, extract(epoch from (v_now - f.sales_start_at)) / extract(epoch from (f.sales_end_at - f.sales_start_at)))) end;
    v_target := v_cap * v_frac;
    v_state := case when v_sold >= 1.05 * v_target then 'ahead' when v_sold < 0.95 * v_target then 'behind' else 'on_pace' end;
    v_pace := jsonb_build_object('event_id', f.id, 'slug', f.slug, 'title', f.title, 'sold', v_sold, 'capacity_active', v_cap,
                                 'target_to_date', round(v_target), 'state', v_state);
  end if;

  return jsonb_build_object(
    'kpis', jsonb_build_object('revenue_cents', v_rev, 'tickets_sold', v_tix, 'orders', v_orders,
                               'avg_order_cents', case when v_orders = 0 then 0 else round(v_rev::numeric / v_orders) end,
                               'revenue_8w_cents', v_8w_rev, 'revenue_prev_8w_cents', v_prev_rev),
    'sales', coalesce(v_sales, '[]'::jsonb),
    'pace', v_pace,
    'server_now', v_now);
end
$$;

-- studio_recent_orders: the last paid or refunded orders, with the buyer as "Maya R." (no email on the overview).
create or replace function public.studio_recent_orders(p_user uuid, p_org uuid, p_limit integer default 10)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  perform public._require_member(p_user, p_org);
  return coalesce((
    select jsonb_agg(x order by (x ->> 'at') desc) from (
      select jsonb_build_object(
          'id', o.id, 'short_id', upper(left(o.id::text, 8)), 'buyer', public.short_name(p.display_name), 'event', e.title, 'event_id', e.id,
          'tiers', (select string_agg(oi.quantity || ' × ' || tt.name, ', ') from public.order_items oi join public.ticket_types tt on tt.id = oi.ticket_type_id where oi.order_id = o.id),
          'total_cents', o.total_cents, 'status', o.status, 'at', coalesce(o.paid_at, o.created_at)) as x
        from public.orders o join public.events e on e.id = o.event_id join public.profiles p on p.id = o.user_id
       where e.organization_id = p_org and o.status in ('paid', 'partially_refunded', 'refund_required', 'refunded')
       order by coalesce(o.paid_at, o.created_at) desc limit least(greatest(p_limit, 1), 50)) q), '[]'::jsonb);
end
$$;

create or replace function public.studio_refund_alerts(p_user uuid, p_org uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  perform public._require_member(p_user, p_org);
  return jsonb_build_object('needs_manual', (select count(*) from public.refunds r join public.orders o on o.id = r.order_id join public.events e on e.id = o.event_id
                                              where e.organization_id = p_org and r.needs_manual and r.status <> 'succeeded'));
end
$$;

-- studio_attendees: one row per ticket, keyset-paginated. Buyer email is visible to organization members (blueprint).
create or replace function public.studio_attendees(
  p_user uuid, p_event uuid, p_q text default null, p_status text default null, p_limit integer default 50, p_after_issued timestamptz default null, p_after_id uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare v_org uuid; v_q text := nullif(btrim(lower(public.f_unaccent(coalesce(p_q, '')))), ''); v_rows jsonb; v_totals jsonb; v_lim int := least(greatest(coalesce(p_limit, 50), 1), 200);
begin
  select organization_id into v_org from public.events where id = p_event;
  if v_org is null then perform public.app_error('not_found', 'TS404'); end if;
  perform public._require_member(p_user, v_org);
  if p_status is not null and p_status not in ('valid', 'used', 'refunded', 'cancelled') then perform public.app_error('invalid_request', 'TS400'); end if;

  select coalesce(jsonb_agg(r order by (r ->> 'issued_at') desc, (r ->> 'ticket_id') desc), '[]'::jsonb) into v_rows from (
    select jsonb_build_object(
        'ticket_id', t.id, 'code', t.code, 'attendee', t.attendee_name, 'email', pr.email, 'tier', tt.name, 'ticket_status', t.status,
        'order_id', o.id, 'order_short', upper(left(o.id::text, 8)), 'order_status', o.status, 'ordered_at', coalesce(o.paid_at, o.created_at),
        'issued_at', t.issued_at,
        'checked_in_at', (select min(c.scanned_at) from public.check_ins c where c.ticket_id = t.id and c.result = 'entered')) as r
      from public.tickets t
      join public.order_items oi on oi.id = t.order_item_id
      join public.orders o on o.id = oi.order_id
      join public.profiles pr on pr.id = o.user_id
      join public.ticket_types tt on tt.id = t.ticket_type_id
     where t.event_id = p_event
       and (p_status is null or t.status = p_status)
       and (v_q is null or public.f_unaccent(lower(t.attendee_name)) like '%' || replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%'
            or lower(pr.email) like '%' || replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%'
            or lower(t.code) like '%' || replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%'
            or lower(o.id::text) like replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%')
       and (p_after_issued is null or (t.issued_at, t.id) < (p_after_issued, p_after_id))
     order by t.issued_at desc, t.id desc
     limit v_lim) q;

  select jsonb_build_object(
      'tickets', count(*), 'valid', count(*) filter (where t.status = 'valid'), 'used', count(*) filter (where t.status = 'used'),
      'refunded', count(*) filter (where t.status = 'refunded'), 'cancelled', count(*) filter (where t.status = 'cancelled'),
      'checked_in', (select count(*) from public.check_ins c where c.event_id = p_event and c.result = 'entered'),
      'orders', (select count(*) from public.orders o where o.event_id = p_event and o.status in ('paid', 'partially_refunded', 'refund_required', 'refunded')))
    into v_totals from public.tickets t where t.event_id = p_event;

  return jsonb_build_object('rows', v_rows, 'totals', v_totals);
end
$$;

select public.lock_function_privileges();
