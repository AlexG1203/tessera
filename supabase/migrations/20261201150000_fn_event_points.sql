-- 0031 event_points (should-have S8, map view behind FEATURE_MAP).
-- For a list of event ids, the venue's coordinates. The map asks for the ids the Explore list already returned, so list and map are the SAME
-- filtered set by construction and can never disagree. Only published events, only venues that have coordinates. Service role only.
create or replace function public.event_points(p_ids uuid[])
returns table (event_id uuid, lat numeric, lng numeric, venue_name text, city text)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select e.id, v.lat, v.lng, v.name, v.city
    from public.events e join public.venues v on v.id = e.venue_id
   where e.id = any (coalesce(p_ids, '{}'::uuid[])) and e.status = 'published' and v.lat is not null and v.lng is not null
   limit 200
$$;

select public.lock_function_privileges();
