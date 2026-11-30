-- 0034 cancel_refund_progress (should-have S5). How far the refunds of a cancelled event have got. Counted in one query joined in the database
-- (an event can have thousands of orders, which must never be passed around as a list of ids). Members only; 404 otherwise.
create or replace function public.cancel_refund_progress(p_user uuid, p_event uuid)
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
  return (select jsonb_build_object(
      'total', count(*),
      'sent', count(*) filter (where r.status = 'succeeded'),
      'waiting', count(*) filter (where r.status <> 'succeeded' and not r.needs_manual),
      'needs_manual', count(*) filter (where r.needs_manual),
      'refunded_cents', coalesce(sum(r.amount_cents) filter (where r.status = 'succeeded'), 0),
      'total_cents', coalesce(sum(r.amount_cents), 0))
    from public.refunds r join public.orders o on o.id = r.order_id
   where o.event_id = p_event and r.reason = 'event_cancelled');
end
$$;

select public.lock_function_privileges();
