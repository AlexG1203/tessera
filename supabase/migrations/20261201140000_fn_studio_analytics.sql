-- 0030 studio_analytics (should-have S6). One read model for the analytics page: the checkout funnel, revenue per ticket type, and the channel split,
-- for a whole organization or one of its events. Page views are NOT tracked in this prototype, so the funnel starts at "holds created" and is
-- labelled "Checkout funnel", never "visitors". Revenue uses the same rule as the overview: paid and partly refunded orders, at their order total.
create or replace function public.studio_analytics(p_user uuid, p_org uuid, p_event uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare v_holds bigint; v_orders bigint; v_paid bigint; v_tiers jsonb; v_channels jsonb;
begin
  if not exists (select 1 from public.organization_members m where m.organization_id = p_org and m.user_id = p_user) then
    perform public.app_error('not_found', 'TS404');
  end if;
  if p_event is not null and not exists (select 1 from public.events e where e.id = p_event and e.organization_id = p_org) then
    perform public.app_error('not_found', 'TS404');
  end if;

  select count(*) into v_holds from public.inventory_holds h join public.events e on e.id = h.event_id
   where e.organization_id = p_org and (p_event is null or e.id = p_event) and h.crew_plan_id is null;
  select count(*) into v_orders from public.orders o join public.events e on e.id = o.event_id
   where e.organization_id = p_org and (p_event is null or e.id = p_event) and o.crew_seat_id is null;
  select count(*) into v_paid from public.orders o join public.events e on e.id = o.event_id
   where e.organization_id = p_org and (p_event is null or e.id = p_event) and o.crew_seat_id is null and o.status in ('paid', 'partially_refunded');

  select coalesce(jsonb_agg(jsonb_build_object('event', t.event_title, 'tier', t.tier, 'tickets', t.tickets, 'revenue_cents', t.revenue) order by t.revenue desc, t.event_title, t.tier), '[]'::jsonb)
    into v_tiers
    from (select e.title as event_title, tt.name as tier, sum(oi.quantity) as tickets, sum(oi.quantity * (oi.unit_price_cents + oi.unit_fee_cents)) as revenue
            from public.order_items oi join public.orders o on o.id = oi.order_id join public.ticket_types tt on tt.id = oi.ticket_type_id join public.events e on e.id = o.event_id
           where e.organization_id = p_org and (p_event is null or e.id = p_event) and o.status in ('paid', 'partially_refunded')
           group by e.title, tt.name) t;

  select coalesce(jsonb_agg(jsonb_build_object('source', s.source, 'orders', s.orders, 'revenue_cents', s.revenue) order by s.revenue desc, s.source), '[]'::jsonb)
    into v_channels
    from (select coalesce(o.source, 'direct') as source, count(*) as orders, sum(o.total_cents) as revenue
            from public.orders o join public.events e on e.id = o.event_id
           where e.organization_id = p_org and (p_event is null or e.id = p_event) and o.status in ('paid', 'partially_refunded')
           group by 1) s;

  return jsonb_build_object('funnel', jsonb_build_object('holds', v_holds, 'orders', v_orders, 'paid', v_paid), 'tiers', v_tiers, 'channels', v_channels);
end
$$;

select public.lock_function_privileges();
