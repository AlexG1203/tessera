# TESSERA — IMPLEMENTATION PLAN
## PART III-C — RLS and authorization (section 20)

> Goal: even if a route handler has a bug, the database refuses cross-user and cross-organization access. Two enforcement layers exist on purpose (BP L688, R-20): **(1) handler checks** and **(2) RLS + column privileges + guard triggers + definer functions that re-check membership.**
> All policies/grants live in migration **0015** (tables are created with RLS enabled and *no policies* in 0002–0006, i.e. deny-by-default during development).

---

## 20. RLS and authorization

### 20.1 Principles

1. **Roles in play:** `anon` (no session), `authenticated` (user JWT; `auth.uid()` set), `service_role` (server-only, bypasses RLS). The Supabase `postgres` owner is used only by migrations.
2. **Deny by default:** `ALTER TABLE … ENABLE ROW LEVEL SECURITY` on **every** table in `public` (test: `select tablename from pg_tables where schemaname='public' and not rowsecurity` returns 0 rows). Then `REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated` and re-grant only what is listed below. Same for sequences and functions.
3. **Permissions come from rows, never claims:** policies call SECURITY DEFINER helpers that read `organization_members` / `event_staff`. **No policy reads `auth.jwt()` metadata** (`user_metadata` is client-editable). There is no role column to read (R-02).
4. **Column privileges protect fields RLS cannot** (RLS is row-level): sold counters, statuses, `version`, `is_platform_admin`, prices after sales.
5. **Mutations on money/inventory/door are not exposed to clients at all** — no INSERT/UPDATE/DELETE grants; only definer functions callable by `service_role` (R-20a).
6. **PostgREST exposure test:** a user-JWT client calling any definer function other than the whitelist gets `permission denied` / 404 (`tests/integration/security-grants.test.ts`). **Whitelist (exactly):** the four RLS helpers (`is_org_member`, `is_event_org_member`, `is_event_staff`, `is_plan_member`) and the two read-only public functions `get_availability`, `search_events`.

### 20.2 Helper functions (SECURITY DEFINER, STABLE, `search_path` pinned; EXECUTE granted to `anon, authenticated`)

```sql
create or replace function is_org_member(p_org uuid, p_roles text[] default null) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from organization_members m
                  where m.organization_id = p_org and m.user_id = auth.uid()
                    and (p_roles is null or m.role = any(p_roles))) $$;

create or replace function is_event_org_member(p_event uuid, p_roles text[] default null) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from events e join organization_members m on m.organization_id = e.organization_id
                  where e.id = p_event and m.user_id = auth.uid() and (p_roles is null or m.role = any(p_roles))) $$;

create or replace function is_event_staff(p_event uuid, p_roles text[] default null) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from event_staff s where s.event_id = p_event and s.user_id = auth.uid()
                    and (p_roles is null or s.role = any(p_roles))) $$;

create or replace function is_plan_member(p_plan uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from crew_plans p where p.id = p_plan and p.host_id = auth.uid())
      or exists (select 1 from crew_seats s where s.plan_id = p_plan and s.user_id = auth.uid()) $$;
```

### 20.3 Table privileges and policies (complete)

Legend: **R** read, **I** insert, **U** update, **D** delete. "Org writer" = `is_org_member(org, '{owner,manager}')`. "Org reader" = any membership role (owner, manager, viewer). "SR" = service role only.

| Table | anon | authenticated (user client) | Policy / grant detail | Service role |
|---|---|---|---|---|
| `profiles` | — | **R own**; **U own** (columns `display_name, city, preferences` only) | `select using (id = auth.uid())`; `update using/with check (id = auth.uid())` + `GRANT UPDATE (display_name, city, preferences)`; **no INSERT policy** (trigger creates rows); `is_platform_admin`, `email` never updatable | R/I/U/D |
| `organizations` | **R** (all) | **R** (all) | `select using (true)` — name/slug/description/logo are public by design (event pages show the organizer). **U** for owners: `update using (is_org_member(id,'{owner}'))` + `GRANT UPDATE (description, logo_url)` **[TD]** (the only owner-vs-manager difference in the prototype) | SR for create/status |
| `organization_members` | — | **R**: own rows, plus all rows of orgs where I am a member | `select using (user_id = auth.uid() or is_org_member(organization_id))`; no I/U/D (invitation UI is Future, BP L226) | SR |
| `event_staff` | — | **R** own rows; org readers of the event's org see its staff | `select using (user_id = auth.uid() or is_event_org_member(event_id))`; no I/U/D | SR |
| `venues` | **R** | **R**; **I** | `insert with check (organization_id is not null and is_org_member(organization_id,'{owner,manager}'))`; **no U/D** (R-15, avoids editing a venue that other events use) | SR |
| `performers` | **R** | **R** | `select using (true)`; no writes (lineup picks existing performers; creating performers is not in MUST scope) | SR |
| `events` | **R** where `status in ('published','completed','cancelled')` | same **plus** org readers see drafts of their org; **I/U/D** for org writers | `select using (status in ('published','completed','cancelled') or is_org_member(organization_id))`; `insert with check (is_org_member(organization_id,'{owner,manager}') and status='draft')`; `update using (is_org_member(organization_id,'{owner,manager}')) with check (is_org_member(organization_id,'{owner,manager}'))`; `delete using (is_org_member(organization_id,'{owner,manager}') and status='draft')`. **Column grants:** INSERT/UPDATE on every column **except** `status, version, published_at, cancelled_at, updated_at` (trigger-owned) and `is_featured` (service-only, R-33). `organization_id` immutable (trigger) so an event cannot be moved to a foreign org. Discovery code adds `status='published'` explicitly | SR |
| `event_performers` | **R** if the event is public | **R** same; **I/U/D** org writers | `select using (exists (select 1 from events e where e.id = event_id))` (events policy applies inside the subquery); writes `with check (is_event_org_member(event_id,'{owner,manager}'))` | SR |
| `ticket_types` | **R** if event public | **R** same + org readers see draft tiers; **I/U/D** org writers | `select using (exists (select 1 from events e where e.id = event_id))`; `insert/update with check (is_event_org_member(event_id,'{owner,manager}'))`; `delete using (is_event_org_member(...) and not exists (…order_items…))`. **Column grants:** INSERT/UPDATE `(event_id[insert only], name, description, price_cents, currency, quantity_total, per_order_max, sale_start_at, sale_end_at, sort)` — **`quantity_sold`, `is_active` excluded** (`is_active` flips only via `set_ticket_type_active`, which also releases holds). Guard triggers (§18.9) add price lock after sales and the capacity rule | SR |
| `promo_codes` (S1) | — | **R/I/U/D** org writers; org readers **R** | `using/with check (is_event_org_member(event_id, …))`; `used_count` excluded from column grants; **never readable by buyers** — validation happens inside `create_order` | SR |
| `inventory_holds` | — | **R own** | `select using (user_id = auth.uid())`; no writes | SR |
| `inventory_hold_items` | — | **R** items of my holds | `select using (exists (select 1 from inventory_holds h where h.id = hold_id and h.user_id = auth.uid()))`; no writes | SR |
| `crew_plans` | — | **R** if I am host or seat holder | `select using (is_plan_member(id))`; no writes | SR |
| `crew_seats` | — | **R own seat rows only** | `select using (user_id = auth.uid())`; **roster of other members is exposed only through the view below** | SR |
| view `crew_seat_roster` | — | **R** | `create view crew_seat_roster with (security_invoker = false) as select s.plan_id, s.id as seat_id, s.seat_no, s.status, s.display_name, (s.user_id = auth.uid()) as is_mine from crew_seats s where is_plan_member(s.plan_id)`; **no `user_id`, `order_id`, `hold_item_id` columns** (BP L689: names and statuses, not other members' orders). `GRANT SELECT … TO authenticated` | SR |
| `orders` | — | **R** own; **R** org readers for their events | `select using (user_id = auth.uid() or is_event_org_member(event_id))`; no writes | SR |
| `order_items` | — | **R** via visible orders | `select using (exists (select 1 from orders o where o.id = order_id))` | SR |
| `payments` | — | **R** own only | `select using (exists (select 1 from orders o where o.id = order_id and o.user_id = auth.uid()))` (organizers see money through read models, not provider refs) | SR |
| `refunds` | — | **R** own only | same pattern as payments | SR |
| `webhook_events` | — | — | RLS on, **no policy, no grant** | SR |
| `tickets` | — | **R** own; **R** org readers for their events | `select using (owner_id = auth.uid() or is_event_org_member(event_id))`; **no writes**. **Door staff have no table policy**: they read minimal fields through `door_lookup` (stricter than BP L689, intentional) | SR |
| `check_ins` | — | **R** org readers of the event | `select using (is_event_org_member(event_id))`; staff read through `door_occupancy`/`check_in` outputs | SR |
| `audit_log` | — | — | RLS on, **no policy**, privileges: `GRANT SELECT, INSERT TO service_role` only; trigger blocks UPDATE/DELETE/TRUNCATE (BP L578, L689) | SR insert/select |
| `app_settings` | — | — | RLS on, no policy | SR |
| `storage.objects` (`event-images`) | **R** (public bucket) | no INSERT/UPDATE/DELETE policy | **Uploads use server-issued signed upload URLs** (§21.9) after a membership check; bucket limits: 5 MB, `image/jpeg,image/png,image/webp`; object path `events/<event_id>/<uuid>.<ext>` is generated by the server | SR (signing) |

**Platform admin (`profiles.is_platform_admin`)**: no policy or function reads it in the prototype; it can be set only by the service role (seed). No admin UI exists. A test asserts that a user-JWT `update profiles set is_platform_admin = true` fails (column privilege).

### 20.4 Guard triggers that complement RLS

| Trigger | Blocks |
|---|---|
| `events_guard` (BEFORE UPDATE) | status changes outside `publish_event`/S5 cancel; `organization_id`, `slug` (after publish) edits; `venue_id` after first order; `capacity` below sold+held; date changes after sales began without `app.confirm_dates='on'` (BP L754) |
| `ticket_types_guard` | `quantity_sold`/`is_active` edits (defence if a column grant were mis-set); price change after any order item references the tier; `quantity_total < sold + held`; Σ tiers > `least(event.capacity, venue.capacity)` (BP L626); DELETE when referenced |
| `venues_capacity_guard` | capacity reduction below a non-draft event's capacity |
| `audit_log_immutable` | UPDATE / DELETE / TRUNCATE (except inside `demo_reset()`) |
| `enforce_*_transition` | illegal status edges (T12) |
| `profiles_protect` (BEFORE UPDATE) | any change to `id`, `email`, `is_platform_admin` unless `current_user = 'service_role'` (second line of defence behind column grants) |

### 20.5 Handler-layer authorization (the other layer)

`src/lib/auth/*` helpers, called at step 3–4 of the request lifecycle (§15.3):

| Helper | Logic | Used by |
|---|---|---|
| `requireUser(req)` | `supabase.auth.getUser()` (server-validated JWT, **never** `getSession()` alone); 401 `unauthenticated` | all user routes |
| `requireOrgRole(orgId, roles)` | service-client query on `organization_members` for `(orgId, user.id)`; 403 `forbidden` when missing/insufficient | Studio routes |
| `requireEventOrgRole(eventId, roles)` | event → organization → membership | Studio event routes |
| `requireEventStaff(eventId, roles)` | `event_staff` row | Door routes |
| `requireOwner(resource)` | row `user_id = user.id`; returns **404** (not 403) to avoid existence leaks | holds/orders/tickets |
| `requireCron(req)` | constant-time compare of `Authorization: Bearer ${CRON_SECRET}` | `/api/internal/*` |

Post-login destination (`lib/auth/redirect.ts`, R-02): `orgMemberships.length ≥ 1 → /studio` · else `staffAssignments.length === 1 → /door/[eventId]` · else `safeNext ?? /`. Users with several environments get the account-menu switcher (Tessera / Studio per org / Door per event). The UI hides links the server would refuse; refusing is always the server's job.

### 20.6 Preventing privilege escalation — and how it is tested (T9 expanded)

`tests/integration/rls.test.ts` builds **real user sessions** (via `supabase.auth.signInWithPassword` against the local stack) for: Maya, Luca, Dani (owner A), Sara (manager A), Mihai (viewer A), Tudor (lead, event A1), an **org B owner**, and anon. Every cell below is an executable assertion (user-scoped PostgREST client unless stated).

| # | Attack / scenario | Expected |
|---|---|---|
| 1 | Org B owner reads org A's drafts, ticket types, orders, tickets, check-ins | 0 rows |
| 2 | Org B owner `insert into events (organization_id = A)` | RLS violation |
| 3 | Org B owner `update events set title … where id = A-event` | 0 rows affected |
| 4 | Mihai (viewer A) `insert/update/delete` on `events`, `ticket_types`, `event_performers`, `venues` | denied |
| 5 | Mihai calls `POST /api/studio/events/:id/publish`, `PATCH`, tier CRUD, CSV export-with-write | 403 (handler) **and** `publish_event` raises `forbidden` when invoked directly with his id |
| 6 | Sara (manager A) edits and publishes A events | allowed; cannot update `organizations.description` (owner-only) |
| 7 | Dani (owner) updates `organizations.description`; tries `name` / `slug` / `status` | description OK; others denied (column grant) |
| 8 | Any user `update profiles set is_platform_admin = true` | denied |
| 9 | Any user `insert into organization_members (self, role 'owner')`; `update … set role` | denied (no policy) |
| 10 | Any user inserts into `event_staff` for self | denied |
| 11 | Event creator `update events set status='published'` (bypassing the checklist) | denied (column grant + guard) |
| 12 | `update ticket_types set quantity_sold = 0` / `is_active` via client | denied |
| 13 | `update events set organization_id = B` (steal/move) | denied |
| 14 | Maya selects Luca's tickets/orders/holds/payments/refunds | 0 rows |
| 15 | Maya `update tickets set status='valid'` on her refunded ticket | denied (no policy) |
| 16 | Maya inserts an `orders` row / `payments` row / `check_ins` row / `inventory_holds` row directly | denied |
| 17 | Crew member Luca selects `crew_seat_roster` of his plan: sees names + statuses; does **not** see `order_id`; cannot select other plans; cannot select other members' `crew_seats` rows | as stated |
| 18 | Non-member selects `crew_plans` row | 0 rows |
| 19 | Tudor (lead, event A1) `select * from tickets` | 0 rows (no table policy); `door_lookup` through the API returns only the minimal fields for A1; scanning an A2 ticket → `wrong_event`; his token cannot call `door_*` for A2 (403) |
| 20 | Anon selects `orders`, `tickets`, `inventory_*`, `webhook_events`, `audit_log`, `profiles`, draft events | denied / 0 rows |
| 21 | Anyone updates/deletes `audit_log` (also through `service_role`, which is blocked by the trigger) | raises |
| 22 | User JWT calls `rpc('reserve_inventory'|'apply_payment_event'|'check_in'|'demo_reset'|…)` | `permission denied` (no EXECUTE) |
| 23 | Forged `user_metadata.role = 'owner'` on signup, then probing Studio | nothing changes (no code reads it) |
| 24 | Studio wizard: org A writer inserts a `venues` row with `organization_id = B` | denied |
| 25 | Org-reader (viewer) reading **attendee e-mails** through `GET …/attendees` | allowed (BP L676 "Org member"), and the export is audited; viewers cannot export **if** the policy decision "export = owner/manager" is chosen — **[OQ-A]** default: viewers may view but not export (CSV needs owner/manager) |
| 26 | Direct handler calls with a valid session for another user's `hold/order/ticket id` | 404, never 403 (no existence leak) |

**[OQ-A]** The blueprint says attendees list+export is "Org member" (L676) while viewers are "read-only" (L689). A CSV download is a read. **Default in this plan:** viewers may **list** but the **CSV export button is available to owner/manager only** because exports are audited, bulk PII; change to "all org members" if you prefer — the code path is one boolean.

### 20.7 Security regression guards (run in CI and before each deploy)

1. `tests/integration/rls.test.ts` (T9) and `security-grants.test.ts`.
2. `scripts/check-bundle.ts` (§13.3): no secret strings in client bundles.
3. ESLint `no-restricted-imports` for admin client/signer in client code.
4. A lint test greps `supabase/migrations/*.sql` for: `create function` without `security definer` among business functions; missing `set search_path`; missing `revoke … from public`; bare `now()`.

Next: **`04a-api-endpoints.md`** (section 21), **`04b-auth-payments-tokens.md`** (sections 22–25).
