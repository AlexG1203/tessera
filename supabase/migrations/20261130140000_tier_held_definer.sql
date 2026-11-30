-- 0021 tier_held as SECURITY DEFINER
-- BUG FOUND BY TEST: tier_held() ran with the CALLER's rights. Inside the guard triggers an organizer's session can see only
-- its OWN hold items (Row Level Security), so it counted zero and "quantity cannot drop below sold + held" and "capacity cannot
-- drop below sold + held" ignored every buyer's holds. The count itself is not sensitive (a single integer per tier, already
-- public through availability), so it is safe to compute with definer rights. It stays read-only and is already allowlisted.
create or replace function public.tier_held(p_tier uuid)
returns integer
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(sum(i.quantity), 0)::integer
    from public.inventory_hold_items i
    join public.inventory_holds h on h.id = i.hold_id
   where i.ticket_type_id = p_tier
     and i.status = 'active'
     and (h.expires_at > public.app_now() or i.protected_until > public.app_now())
$$;
select public.lock_function_privileges();
