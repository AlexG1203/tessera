-- 0024 _give_back_seat: only an invited or claimed seat can be given back
-- The plan (18.7) allows leave_seat and remove_seat for `invited|claimed` seats only. The first version also let a payment_failed
-- seat through, which the seat state machine refuses (payment_failed -> removed/declined is not a legal move), so it would have
-- raised illegal_transition. Say so plainly instead: a seat whose payment failed is still the member's to retry.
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
  if s.status not in ('invited', 'claimed') then perform public.app_error('seat_not_removable', 'TS409'); end if;
  perform public._release_item(s.hold_item_id, 'seat_removed');
  update public.crew_seats set status = p_new_status, paying_since = null where id = p_seat;
  perform public._refresh_hold_status(pl.hold_id);
  perform public._refresh_plan_status(p_plan);
end
$$;
select public.lock_function_privileges();
