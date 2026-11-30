-- 0020 set_ticket_type_active
-- Turning a ticket type off (or on). Deactivating releases every hold on it that is not protected by a payment in flight
-- (reason tier_deactivated, R-17), under the tier lock, so availability and the buyer's checkout agree. Owner or manager only.
create or replace function public.set_ticket_type_active(p_actor uuid, p_tier uuid, p_active boolean)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_event uuid; v_org uuid; it record; v_released int := 0; v_hold uuid; v_skipped int := 0;
begin
  select t.event_id, e.organization_id into v_event, v_org from public.ticket_types t join public.events e on e.id = t.event_id where t.id = p_tier;
  if v_org is null then perform public.app_error('not_found', 'TS404'); end if;
  if not exists (select 1 from public.organization_members where organization_id = v_org and user_id = p_actor) then perform public.app_error('not_found', 'TS404'); end if;
  if not exists (select 1 from public.organization_members where organization_id = v_org and user_id = p_actor and role in ('owner', 'manager')) then
    perform public.app_error('forbidden', 'TS403');
  end if;

  perform public._lock_tiers(array[p_tier]);                                                       -- L1
  if p_active then
    -- re-activating must not break the capacity rule (the guard trigger checks the sum)
    update public.ticket_types set is_active = true where id = p_tier;
  else
    update public.ticket_types set is_active = false where id = p_tier;
    for it in select i.id, i.hold_id from public.inventory_hold_items i where i.ticket_type_id = p_tier and i.status = 'active' order by i.id loop
      if public._release_item(it.id, 'tier_deactivated') then v_released := v_released + 1; else v_skipped := v_skipped + 1; end if;
      perform public._refresh_hold_status(it.hold_id);
    end loop;
  end if;
  perform public.audit(p_actor, case when p_active then 'tier.activated' else 'tier.deactivated' end, 'ticket_type', p_tier, jsonb_build_object('released_holds', v_released));
  return jsonb_build_object('active', p_active, 'released_holds', v_released, 'protected_holds', v_skipped);
end
$$;
select public.lock_function_privileges();
