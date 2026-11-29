-- 0015 rls_and_grants
-- Supabase gives anon/authenticated EVERY privilege on new tables (incl. TRUNCATE, which RLS does not cover).
-- Step 1 revokes it all. Step 2 grants back the minimum per table. Step 3 adds policies.
-- Permissions come ONLY from membership rows (organization_members, event_staff) and row ownership; there is no
-- global role and nothing here reads JWT metadata. Money, inventory and Door mutations are not exposed at all:
-- they go through service-role-only SECURITY DEFINER functions.

revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on tables from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on sequences from anon, authenticated;

-- Extra RLS helper: is the current user the host or a seat holder of this crew plan?
create or replace function public.is_plan_member(p_plan uuid)
returns boolean
language sql stable security definer
set search_path = public, pg_temp
as $$
  select exists (select 1 from public.crew_plans p where p.id = p_plan and p.host_id = auth.uid())
      or exists (select 1 from public.crew_seats s where s.plan_id = p_plan and s.user_id = auth.uid())
$$;

-- ---------------------------------------------------------------- profiles
-- Own row only. Only display_name, city and preferences are writable (email, id, is_platform_admin are not).
grant select on public.profiles to authenticated;
grant update (display_name, city, preferences) on public.profiles to authenticated;
create policy profiles_select_own on public.profiles for select to authenticated using (id = auth.uid());
create policy profiles_update_own on public.profiles for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

-- ---------------------------------------------------------------- organizations / membership / staff
-- Name, slug, description and logo are public by design (event pages show the organizer).
grant select on public.organizations to anon, authenticated;
grant update (description, logo_url) on public.organizations to authenticated;
create policy organizations_select_all on public.organizations for select to anon, authenticated using (true);
create policy organizations_update_owner on public.organizations for update to authenticated
  using (public.is_org_member(id, array['owner'])) with check (public.is_org_member(id, array['owner']));

grant select on public.organization_members to authenticated;
create policy members_select on public.organization_members for select to authenticated
  using (user_id = auth.uid() or public.is_org_member(organization_id));

grant select on public.event_staff to authenticated;
create policy staff_select on public.event_staff for select to authenticated
  using (user_id = auth.uid() or public.is_event_org_member(event_id));

-- ---------------------------------------------------------------- venues, performers (public read)
grant select on public.venues to anon, authenticated;
grant insert (organization_id, name, city, country, address, lat, lng, capacity) on public.venues to authenticated;
create policy venues_select_all on public.venues for select to anon, authenticated using (true);
create policy venues_insert_org on public.venues for insert to authenticated
  with check (organization_id is not null and public.is_org_member(organization_id, array['owner', 'manager']));

grant select on public.performers to anon, authenticated;
create policy performers_select_all on public.performers for select to anon, authenticated using (true);

-- ---------------------------------------------------------------- events
-- Public sees published/completed/cancelled; organization members also see their drafts.
-- status, version, published_at, cancelled_at, is_featured, search_text are NOT in the writable column lists.
grant select on public.events to anon, authenticated;
grant insert (organization_id, venue_id, slug, title, summary, description, category, tags, cover_url, starts_at, ends_at,
              doors_at, sales_start_at, sales_end_at, capacity, age_min, max_tickets_per_order, refund_policy, faq)
  on public.events to authenticated;
grant update (venue_id, title, summary, description, category, tags, cover_url, starts_at, ends_at, doors_at,
              sales_start_at, sales_end_at, capacity, age_min, max_tickets_per_order, refund_policy, faq, slug)
  on public.events to authenticated;
grant delete on public.events to authenticated;

create policy events_select on public.events for select to anon, authenticated
  using (status in ('published', 'completed', 'cancelled') or public.is_org_member(organization_id));
create policy events_insert on public.events for insert to authenticated
  with check (status = 'draft' and public.is_org_member(organization_id, array['owner', 'manager']));
create policy events_update on public.events for update to authenticated
  using (public.is_org_member(organization_id, array['owner', 'manager']))
  with check (public.is_org_member(organization_id, array['owner', 'manager']));
create policy events_delete on public.events for delete to authenticated
  using (status = 'draft' and public.is_org_member(organization_id, array['owner', 'manager']));

-- ---------------------------------------------------------------- event_performers
grant select on public.event_performers to anon, authenticated;
grant insert, update, delete on public.event_performers to authenticated;
create policy event_performers_select on public.event_performers for select to anon, authenticated
  using (exists (select 1 from public.events e where e.id = event_id));   -- the events policy applies inside the subquery
create policy event_performers_write on public.event_performers for all to authenticated
  using (public.is_event_org_member(event_id, array['owner', 'manager']))
  with check (public.is_event_org_member(event_id, array['owner', 'manager']));

-- ---------------------------------------------------------------- ticket_types
-- quantity_sold and is_active are NOT writable here (is_active flips only via a function that also releases holds).
grant select on public.ticket_types to anon, authenticated;
grant insert (event_id, name, description, price_cents, currency, quantity_total, per_order_max, sale_start_at, sale_end_at, sort)
  on public.ticket_types to authenticated;
grant update (name, description, price_cents, quantity_total, per_order_max, sale_start_at, sale_end_at, sort)
  on public.ticket_types to authenticated;
grant delete on public.ticket_types to authenticated;
create policy ticket_types_select on public.ticket_types for select to anon, authenticated
  using (exists (select 1 from public.events e where e.id = event_id));
create policy ticket_types_write on public.ticket_types for all to authenticated
  using (public.is_event_org_member(event_id, array['owner', 'manager']))
  with check (public.is_event_org_member(event_id, array['owner', 'manager']));

-- ---------------------------------------------------------------- promo codes (S1): organization members only, never buyers
grant select on public.promo_codes to authenticated;
grant insert (event_id, code, kind, value, max_uses, valid_from, valid_to, is_active) on public.promo_codes to authenticated;
grant update (code, kind, value, max_uses, valid_from, valid_to, is_active) on public.promo_codes to authenticated;
create policy promo_select on public.promo_codes for select to authenticated using (public.is_event_org_member(event_id));
create policy promo_write on public.promo_codes for all to authenticated
  using (public.is_event_org_member(event_id, array['owner', 'manager']))
  with check (public.is_event_org_member(event_id, array['owner', 'manager']));

-- ---------------------------------------------------------------- holds (read own; all writes via functions)
grant select on public.inventory_holds to authenticated;
create policy holds_select_own on public.inventory_holds for select to authenticated using (user_id = auth.uid());
grant select on public.inventory_hold_items to authenticated;
create policy hold_items_select_own on public.inventory_hold_items for select to authenticated
  using (exists (select 1 from public.inventory_holds h where h.id = hold_id and h.user_id = auth.uid()));

-- ---------------------------------------------------------------- crew plans: members see the plan; seat rows only their own.
-- Other members' names and statuses are exposed ONLY through the roster view below (no user ids, no orders).
grant select on public.crew_plans to authenticated;
create policy crew_plans_select on public.crew_plans for select to authenticated using (public.is_plan_member(id));
grant select on public.crew_seats to authenticated;
create policy crew_seats_select_own on public.crew_seats for select to authenticated using (user_id = auth.uid());

create view public.crew_seat_roster with (security_invoker = false) as
  select s.plan_id, s.id as seat_id, s.seat_no, s.status, s.display_name, coalesce(s.user_id = auth.uid(), false) as is_mine
    from public.crew_seats s
   where public.is_plan_member(s.plan_id);
revoke all on public.crew_seat_roster from public, anon, authenticated;
grant select on public.crew_seat_roster to authenticated;

-- ---------------------------------------------------------------- orders, items, payments, refunds (read only)
grant select on public.orders to authenticated;
create policy orders_select on public.orders for select to authenticated
  using (user_id = auth.uid() or public.is_event_org_member(event_id));
grant select on public.order_items to authenticated;
create policy order_items_select on public.order_items for select to authenticated
  using (exists (select 1 from public.orders o where o.id = order_id));       -- inherits the orders policy
grant select on public.payments to authenticated;
create policy payments_select_own on public.payments for select to authenticated
  using (exists (select 1 from public.orders o where o.id = order_id and o.user_id = auth.uid()));
grant select on public.refunds to authenticated;
create policy refunds_select_own on public.refunds for select to authenticated
  using (exists (select 1 from public.orders o where o.id = order_id and o.user_id = auth.uid()));

-- ---------------------------------------------------------------- tickets and check-ins
-- Door staff get NO table access: they read minimal fields through door_lookup().
grant select on public.tickets to authenticated;
create policy tickets_select on public.tickets for select to authenticated
  using (owner_id = auth.uid() or public.is_event_org_member(event_id));
grant select on public.check_ins to authenticated;
create policy check_ins_select on public.check_ins for select to authenticated using (public.is_event_org_member(event_id));

-- ---------------------------------------------------------------- service-only tables: RLS on, no policy, no grant
-- webhook_events, audit_log, app_settings: only service_role (which bypasses RLS) can touch them.

select public.lock_function_privileges();
-- RLS helpers are the only definer functions the API roles may call (see tests/integration/security-grants.test.ts).
grant execute on function public.is_plan_member(uuid) to anon, authenticated;
grant execute on function public.is_org_member(uuid, text[]) to anon, authenticated;
grant execute on function public.is_event_org_member(uuid, text[]) to anon, authenticated;
grant execute on function public.is_event_staff(uuid, text[]) to anon, authenticated;
grant execute on function public.get_availability(uuid) to anon, authenticated;
