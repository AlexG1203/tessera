-- 0033 cancel_preview (should-have S5). What cancelling an event would do, as numbers, BEFORE anyone presses the button: paid orders to refund, the
-- tickets that would be cancelled, tickets already used (they stay), the total to give back, and holds that would be released. Read only.
-- Members of the organization only (404 otherwise), the same visibility as the rest of Studio.
create or replace function public.cancel_preview(p_user uuid, p_event uuid)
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
  return jsonb_build_object(
    'status', e.status,
    'version', e.version,
    'orders', (select count(*) from public.orders o where o.event_id = p_event and o.status = 'paid'),
    'tickets', (select count(*) from public.tickets t where t.event_id = p_event and t.status = 'valid'
                   and exists (select 1 from public.order_items oi join public.orders o on o.id = oi.order_id where oi.id = t.order_item_id and o.status = 'paid')),
    'used', (select count(*) from public.tickets t where t.event_id = p_event and t.status = 'used'),
    'refund_cents', (select coalesce(sum(p.amount_cents), 0) from public.orders o join lateral
                       (select amount_cents from public.payments where order_id = o.id and status = 'succeeded' order by attempt_no desc limit 1) p on true
                      where o.event_id = p_event and o.status = 'paid'),
    'holds', (select count(*) from public.inventory_hold_items i join public.inventory_holds h on h.id = i.hold_id where h.event_id = p_event and i.status = 'active'));
end
$$;

select public.lock_function_privileges();
