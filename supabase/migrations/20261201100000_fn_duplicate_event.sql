-- 0026 duplicate_event (should-have S3, behind FEATURE_DUPLICATE in the app).
-- Copies what an organizer would retype (text, venue, tiers, lineup) into a NEW DRAFT and nothing that belongs to the old event's
-- history: no dates, no sold counts, no orders, no holds, no promo codes. Owner or manager only; a viewer or another organization's
-- member cannot tell the difference between "forbidden" and "not there" for an event of an organization they are not in.
create or replace function public.duplicate_event(p_actor uuid, p_event uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  e public.events%rowtype;
  n public.events%rowtype;
  v_slug text;
  v_tiers int;
begin
  select * into e from public.events where id = p_event;
  if not found then perform public.app_error('not_found', 'TS404'); end if;
  if not exists (select 1 from public.organization_members m where m.organization_id = e.organization_id and m.user_id = p_actor) then
    perform public.app_error('not_found', 'TS404');
  end if;
  if not exists (select 1 from public.organization_members m where m.organization_id = e.organization_id and m.user_id = p_actor and m.role in ('owner', 'manager')) then
    perform public.app_error('forbidden', 'TS403');
  end if;

  v_slug := left(regexp_replace(e.slug, '-copy-[0-9a-f]{8}$', ''), 80) || '-copy-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8);

  insert into public.events (organization_id, venue_id, slug, title, summary, description, category, tags, cover_url,
                             capacity, age_min, max_tickets_per_order, refund_policy, faq, status)
  values (e.organization_id, e.venue_id, v_slug, left(e.title, 112) || ' (copy)', e.summary, e.description, e.category, e.tags, e.cover_url,
          e.capacity, e.age_min, e.max_tickets_per_order, e.refund_policy, e.faq, 'draft')
  returning * into n;

  -- tiers: same name, text, price, size and limit; nothing sold, on sale from the start, no sale window
  insert into public.ticket_types (event_id, name, description, price_cents, quantity_total, quantity_sold, per_order_max, is_active, sort)
  select n.id, t.name, t.description, t.price_cents, t.quantity_total, 0, t.per_order_max, true, t.sort
    from public.ticket_types t where t.event_id = e.id order by t.sort, t.created_at;
  get diagnostics v_tiers = row_count;

  insert into public.event_performers (event_id, performer_id, role, slot_start, headliner)
  select n.id, p.performer_id, p.role, null, p.headliner from public.event_performers p where p.event_id = e.id;

  perform public.refresh_event_search_text(n.id);
  perform public.audit(p_actor, 'event.duplicated', 'event', n.id, jsonb_build_object('from', e.id, 'tiers', v_tiers));
  return jsonb_build_object('id', n.id, 'slug', n.slug, 'version', n.version, 'status', n.status);
end
$$;

select public.lock_function_privileges();
