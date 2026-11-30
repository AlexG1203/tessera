-- 0029 studio_channel_split (should-have S4). Orders and revenue by the `source` label an order carries ('direct' when none), for ONE event
-- of an organization the caller belongs to. Counts paid and partly refunded orders only, the same rule the overview uses for revenue.
create or replace function public.studio_channel_split(p_user uuid, p_event uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare e public.events%rowtype;
begin
  select * into e from public.events where id = p_event;
  if not found then perform public.app_error('not_found', 'TS404'); end if;
  if not exists (select 1 from public.organization_members m where m.organization_id = e.organization_id and m.user_id = p_user) then
    perform public.app_error('not_found', 'TS404');
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('source', s.source, 'orders', s.orders, 'revenue_cents', s.revenue) order by s.revenue desc, s.source)
      from (select coalesce(o.source, 'direct') as source, count(*) as orders, sum(o.total_cents) as revenue
              from public.orders o
             where o.event_id = p_event and o.status in ('paid', 'partially_refunded')
             group by 1) s
  ), '[]'::jsonb);
end
$$;

select public.lock_function_privileges();
