-- 0027 org_events (should-have S2, public organizer page behind FEATURE_ORG_PAGE).
-- The same rows the Explore page shows (same availability, same all-in price, same "published and not ended" rule), narrowed to one
-- organization. It wraps search_events instead of copying its logic, so the two can never disagree. Service-role only: the page calls
-- it on the server, so it adds nothing to the public API. Covers the soonest 50 events overall, which is far above any demo organization.
create or replace function public.org_events(p_org_slug text, p_limit integer default 24)
returns table (
  event_id uuid, slug text, title text, summary text, category text, tags text[], cover_url text,
  starts_at timestamptz, ends_at timestamptz, city text, venue_name text, organizer_name text, age_min integer,
  from_all_in_cents integer, purchasable_tiers integer, sold_out boolean, last7d_sold integer,
  matched_tags integer, similarity real, cheapest_tier_name text, cheapest_tier_left integer, total_count bigint)
language sql
stable
security definer
set search_path = public, extensions, pg_temp
as $$
  select s.event_id, s.slug, s.title, s.summary, s.category, s.tags, s.cover_url, s.starts_at, s.ends_at, s.city, s.venue_name,
         s.organizer_name, s.age_min, s.from_all_in_cents, s.purchasable_tiers, s.sold_out, s.last7d_sold, s.matched_tags, s.similarity,
         s.cheapest_tier_name, s.cheapest_tier_left, count(*) over ()
    from public.search_events(p_limit => 50) s
    join public.events e on e.id = s.event_id
    join public.organizations o on o.id = e.organization_id
   where o.slug = p_org_slug and o.status = 'active'
   order by s.starts_at, s.event_id
   limit least(greatest(coalesce(p_limit, 24), 1), 50)
$$;

select public.lock_function_privileges();
