-- 0013a search_events
-- One read-only query behind Home, Explore and Ask Tessera. Public data only: it is granted to anon and authenticated
-- (see the allowlist in lock_function_privileges). Rules (decision R-18):
--  * only PUBLISHED events that have not ended;
--  * the price filter means "the cheapest tier you can buy RIGHT NOW (on sale, not sold out), all-in, is <= max";
--  * dates are matched as Europe/Bucharest calendar days, by OVERLAP (a festival matches any day it covers);
--  * every facet is a hard AND filter; ranking only orders the matches.

create or replace function public.search_events(
  p_q text default null,
  p_categories text[] default null,
  p_tags text[] default null,
  p_cities text[] default null,
  p_unknown_cities text[] default null,
  p_from date default null,
  p_to date default null,
  p_max_price_cents integer default null,
  p_family boolean default null,
  p_age integer default null,
  p_available_only boolean default false,
  p_sort text default 'soonest',
  p_limit integer default 12,
  p_offset integer default 0)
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
  with q as (
    select nullif(btrim(lower(public.f_unaccent(coalesce(p_q, '')))), '') as txt
  ), tier_state as (
    select t.event_id, t.id, t.name, t.sort, t.price_cents + public.fee_cents(t.price_cents) as all_in,
           greatest(t.quantity_total - t.quantity_sold - public.tier_held(t.id), 0) as avail,
           (t.is_active and public.app_now() between coalesce(t.sale_start_at, e.sales_start_at) and coalesce(t.sale_end_at, e.sales_end_at)) as on_sale
      from public.ticket_types t join public.events e on e.id = t.event_id
     where e.status = 'published'
  ), agg as (
    select ts.event_id,
           min(ts.all_in) filter (where ts.on_sale and ts.avail > 0) as min_price,
           count(*) filter (where ts.on_sale and ts.avail > 0)::int as purchasable,
           bool_and(ts.avail = 0) filter (where ts.on_sale) as all_sold_out
      from tier_state ts group by ts.event_id
  ), cheapest as (
    select distinct on (ts.event_id) ts.event_id, ts.name as tier_name, ts.avail as tier_left
      from tier_state ts where ts.on_sale and ts.avail > 0
     order by ts.event_id, ts.all_in, ts.sort
  ), recent as (
    select k.event_id, count(*)::int as n
      from public.tickets k where k.issued_at >= public.app_now() - interval '7 days' and k.status <> 'cancelled' group by k.event_id
  ), base as (
    select e.id, e.slug, e.title, e.summary, e.category, e.tags, e.cover_url, e.starts_at, e.ends_at, v.city, v.name as venue_name,
           o.name as organizer_name, e.age_min, e.published_at,
           a.min_price, coalesce(a.purchasable, 0) as purchasable, coalesce(a.all_sold_out, false) as all_sold_out,
           coalesce(r.n, 0) as last7d, c.tier_name, c.tier_left,
           cardinality(array(select unnest(e.tags) intersect select unnest(coalesce(p_tags, '{}')))) as matched,
           case when q.txt is null then 0 else similarity(e.search_text, q.txt) end as sim
      from public.events e
      join public.venues v on v.id = e.venue_id
      join public.organizations o on o.id = e.organization_id
      cross join q
      left join agg a on a.event_id = e.id
      left join cheapest c on c.event_id = e.id
      left join recent r on r.event_id = e.id
     where e.status = 'published' and e.ends_at > public.app_now()
       and (p_categories is null or cardinality(p_categories) = 0 or e.category = any (p_categories))
       and (p_tags is null or cardinality(p_tags) = 0 or e.tags && p_tags)
       and (p_cities is null or cardinality(p_cities) = 0 or v.city = any (p_cities))
       and (p_unknown_cities is null or cardinality(p_unknown_cities) = 0)          -- a city that does not exist matches nothing
       and (p_from is null or (e.ends_at at time zone 'Europe/Bucharest')::date >= p_from)
       and (p_to is null or (e.starts_at at time zone 'Europe/Bucharest')::date <= p_to)
       and (p_max_price_cents is null or a.min_price <= p_max_price_cents)            -- NULL min_price (nothing to buy) never matches
       and (p_family is not true or 'family-friendly' = any (e.tags) or e.age_min = 0)
       and (p_age is null or e.age_min is null or e.age_min <= p_age)
       and (p_available_only is not true or coalesce(a.purchasable, 0) > 0)
       and (q.txt is null or e.search_text ilike '%' || replace(replace(replace(q.txt, '\', '\\'), '%', '\%'), '_', '\_') || '%' or e.search_text % q.txt)
  )
  select b.id, b.slug, b.title, b.summary, b.category, b.tags, b.cover_url, b.starts_at, b.ends_at, b.city, b.venue_name, b.organizer_name, b.age_min,
         b.min_price, b.purchasable, (b.all_sold_out and b.purchasable = 0), b.last7d, b.matched, b.sim::real, b.tier_name, b.tier_left,
         count(*) over () as total_count
    from base b
   order by
     case when p_sort = 'popular' then b.last7d end desc nulls last,
     case when p_sort = 'ask' then b.matched end desc nulls last,
     case when p_sort = 'ask' then b.last7d end desc nulls last,
     case when p_sort = 'price_asc' then b.min_price end asc nulls last,
     case when p_sort = 'newest' then b.published_at end desc nulls last,
     case when p_sort = 'relevance' then b.sim end desc nulls last,
     b.starts_at asc, b.id asc
   limit least(greatest(coalesce(p_limit, 12), 1), 50)
  offset greatest(coalesce(p_offset, 0), 0)
$$;

select public.lock_function_privileges();
