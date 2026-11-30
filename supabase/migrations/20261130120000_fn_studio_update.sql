-- 0018 studio_update_event
-- Autosave needs one atomic step: "update these fields IF the version is still the one the editor saw", with the confirmation
-- flag for date changes set in the SAME transaction. It is SECURITY INVOKER on purpose: it runs as the signed-in organizer, so
-- Row Level Security, the column grants and the guard triggers decide everything. It adds no privilege of its own.
create or replace function public.studio_update_event(p_event uuid, p_version integer, p_fields jsonb, p_confirm_dates boolean default false)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare e public.events%rowtype;
begin
  if p_confirm_dates then perform set_config('app.confirm_dates', 'on', true); end if;
  update public.events set
    title = case when p_fields ? 'title' then p_fields ->> 'title' else title end,
    summary = case when p_fields ? 'summary' then p_fields ->> 'summary' else summary end,
    description = case when p_fields ? 'description' then p_fields ->> 'description' else description end,
    category = case when p_fields ? 'category' then p_fields ->> 'category' else category end,
    tags = case when p_fields ? 'tags' then array(select jsonb_array_elements_text(p_fields -> 'tags')) else tags end,
    age_min = case when p_fields ? 'age_min' then (p_fields ->> 'age_min')::int else age_min end,
    venue_id = case when p_fields ? 'venue_id' then (p_fields ->> 'venue_id')::uuid else venue_id end,
    starts_at = case when p_fields ? 'starts_at' then (p_fields ->> 'starts_at')::timestamptz else starts_at end,
    ends_at = case when p_fields ? 'ends_at' then (p_fields ->> 'ends_at')::timestamptz else ends_at end,
    doors_at = case when p_fields ? 'doors_at' then (p_fields ->> 'doors_at')::timestamptz else doors_at end,
    sales_start_at = case when p_fields ? 'sales_start_at' then (p_fields ->> 'sales_start_at')::timestamptz else sales_start_at end,
    sales_end_at = case when p_fields ? 'sales_end_at' then (p_fields ->> 'sales_end_at')::timestamptz else sales_end_at end,
    capacity = case when p_fields ? 'capacity' then (p_fields ->> 'capacity')::int else capacity end,
    max_tickets_per_order = case when p_fields ? 'max_tickets_per_order' then (p_fields ->> 'max_tickets_per_order')::int else max_tickets_per_order end,
    refund_policy = case when p_fields ? 'refund_policy' then p_fields ->> 'refund_policy' else refund_policy end,
    faq = case when p_fields ? 'faq' then p_fields -> 'faq' else faq end
  where id = p_event and version = p_version
  returning * into e;
  if not found then
    -- not a conflict if the row is simply invisible/unwritable to this user: tell the two apart
    if exists (select 1 from public.events where id = p_event) then
      raise exception 'version_conflict' using errcode = 'TS409', detail = (select version::text from public.events where id = p_event);
    end if;
    raise exception 'not_found' using errcode = 'TS404';
  end if;
  return jsonb_build_object('id', e.id, 'version', e.version, 'status', e.status, 'updated_at', e.updated_at);
end
$$;
grant execute on function public.studio_update_event(uuid, integer, jsonb, boolean) to authenticated, service_role;
revoke execute on function public.studio_update_event(uuid, integer, jsonb, boolean) from anon, public;
