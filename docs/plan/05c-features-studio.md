# TESSERA — IMPLEMENTATION PLAN
## PART IV-C — Product implementation: Tessera Studio, F10–F12 (sections 35–37)

> Studio is **desktop-first, higher information density, cool neutral surfaces** (BP L380, L447). Tokens: background `#F4F5F7`, panel `#FFFFFF`, border `#E3E5E8`; same typography; radius 4/8; borders first, shadow only for popovers/sheets. On phone Studio is **read-only monitoring** (overview, orders/attendees view); editing screens show "Editing is available on desktop" (BP L447).
> Studio layout (`(studio)/layout.tsx`): left `Sidebar` (collapsible, drawer < 1024) with **Overview**, **Events** only (Attendees is an event tab; Orders, Analytics, Promo codes, Team are hidden until built — R-16); organization switcher (if > 1 membership); account menu; role chip ("Owner" / "Manager" / "Viewer"); view-only banner for viewers; `DemoBanner` (fictional data).

---

## 35. F10 — Studio overview (M · Cx M · Phase P3)

**Objective.** One place to see sales: KPIs, an 8-week sales chart, recent orders, and a plain pace indicator (BP L204, L866).
**Persona.** Dani (owner), Sara (manager), Mihai (viewer; read-only).
**Route.** `/studio` (server component). `studio_overview`, `studio_recent_orders` and `studio_refund_alerts` are definer, service-only functions (R-20), so the server component calls them through the admin client **only after** `requireOrgRole(org, any)` has passed; RLS-scoped (user) reads are used for plain table reads such as the events list.
**Components.** `Sidebar`, `KpiCard` ×4, `SalesChart` (Recharts), `PaceCard`, `DataTable` (recent orders), `RefundAlertBanner`, `OrgSwitcher`, `StatusBadge`, skeletons.

### 35.1 Content and definitions

| Element | Definition |
|---|---|
| KPI: **Revenue** | Σ `orders.total_cents` where `status ∈ (paid, partially_refunded)` for the organization's events, **minus** succeeded refunds, last 8 weeks and all-time (all-time main number, "last 8 weeks" delta in caption) — shown in EUR incl. fees (gross) with caption "Gross, fees included" **[TD]** (no payouts exist) |
| KPI: **Tickets sold** | tickets with `status ∈ (valid, used)` for the organization |
| KPI: **Orders** | orders `paid` count |
| KPI: **Avg order** | revenue ÷ orders |
| Delta chips | vs the previous 8-week window; neutral if no prior data |
| **SalesChart** | line chart of **weekly gross revenue** (8 buckets ending the week of "now"; x = week start `d MMM`), toggle *Revenue / Tickets*; **"Target pace" band**: linear target to date for the **featured event** (§35.2) drawn as a dashed line with ±5 % band, **labelled "Target pace", never "forecast"** (R-22); tooltip on hover; < 480 px chart scrolls horizontally (BP L437) |
| **PaceCard** | featured event = the organization's published event with the nearest future `starts_at` (Nocturne for Dani): "**1,090 of 1,200 sold**", progress bar, "Target to date: N", state chip **Ahead / On pace / Behind** (arithmetic §18.9), one templated sentence built from the numbers (`ahead`: "N tickets ahead of a linear sales target"; `on_pace`: "In line with a linear sales target (about T to date)"; `behind`: "N tickets behind a linear sales target") — plain arithmetic, no recommendation engine (Copilot is Future) |
| **Recent orders** | last 10 paid/refunded orders: order short id, buyer display name (`Maya R.`), event, tier summary, total, status badge, time ago. Viewer sees the same (read) |
| **RefundAlertBanner** | if any refund has `needs_manual`: "N refunds need manual handling" (Warning) |
| Events strip | "Your events" cards (title, date, sold/capacity bar, state badge) linking to the manager |

**Seed alignment (BP L866):** for Dani the pace indicator reads **1,090 of 1,200 sold** — derived from the seed: Nocturne tiers 200 + 740 + 150 = **1,090** sold of **1,200** capacity. The tier quantities total the active capacity (200+800+200 = 1,200).

### 35.2 Pace arithmetic (pure function `lib/domain/pace.ts`, mirrored in SQL; unit-tested)

```ts
// target(t) = totalActiveQuantity × clamp((t − salesStart) / (salesEnd − salesStart), 0, 1)
// state: sold ≥ 1.05×target → "ahead"; sold < 0.95×target → "behind"; else "on_pace"
```
Seed gives Nocturne: `sales_start = reference − 8 weeks`, `sales_end = starts_at − 1 h`. With the seed's window (`sales_start` = local midnight 56 days before the evaluation day, `sales_end` = Sat 5 Dec 21:00), the sales window is ≈ 61.9 days at the reference instant (Mon 30 Nov 12:00), the elapsed fraction is **0.913**, so the target is **≈ 1,096** and 1,090 sold is `on_pace` (ratio 0.995, inside ±5 %). **Computed during planning for noon on each day:** 27 Nov 1,045 (on pace) · 29 Nov 1,078 (on pace) · **30 Nov 1,096 (on pace)** · 1 Dec 1,114 (on pace) · 2 Dec 1,132 (on pace, ratio 0.963) · **3 Dec 1,152 (behind, 0.947)** · 4 Dec 1,171 (behind) · 5 Dec 1,192 (behind). **The state is time-dependent by design** — the label flips to `behind` on the afternoon of 3 Dec because the linear target keeps rising while sales are frozen at 1,090 — so the seed assertion evaluates the pace function at a **fixed instant** (`app.now_override = 2026-11-30T12:00+02`, shifted with the seed) and expects `{sold: 1090, capacity: 1200, state: 'on_pace'}`; the live UI simply reports whatever the arithmetic gives at the time. The headline the demo relies on is **"1,090 of 1,200 sold"** (BP L866), which does not depend on the clock.

### 35.3 States, authorization, edge cases

| Concern | Spec |
|---|---|
| Loading | KPI skeletons, chart skeleton, table skeleton |
| Empty | New org without events: "Create your first event" + button (owner/manager) / "No events yet" (viewer) |
| Error | Banner with retry; partial failures (chart) isolated per card |
| Authorization | `requireOrgRole(org, any)`; org from `?org=` validated against memberships; default first membership |
| Cross-org | `?org=<foreign>` → 404; tests T9 |
| Refresh | data revalidated on focus; overview polls every 30 s while visible; numbers tween 250 ms (BP L452) with reduced-motion fallback |
| Phone | single column, read-only |
**Acceptance (Scenario 2 steps 1–2, BP L865–866):** Dani logs in → `/studio`; KPIs show organization totals; chart shows the last 8 weeks; pace indicator reads Nocturne **1,090 of 1,200**; no data from another organization is visible; Mihai sees the same screens without write controls.
**Tests.** Unit (`pace`, KPI aggregation vs fixture), integration (`studio_overview` numbers equal seed expectations; refunds subtracted; org isolation), Playwright (Scenario 2 steps 1–2), axe/responsive.
**Depends on:** F9, seed v2 (historic orders), migration 0013. **Order:** SQL read models → page shell → KPI → chart → pace → recent orders → alerts.

---

## 36. F11 — Event wizard, tier management and publishing (M · Cx H · Phase P3)

**Objective.** "Publish in about 10 minutes": 7-step wizard, **autosaved drafts**, live capacity checks, a publish gate that names every blocker, safe editing after sales begin (BP L205, L176–178, L867–869).
**Persona.** Dani/Sara creating "Spring Open Mic" (culture, Cluj Cultural Hall, capacity 300).
**Routes.** `/studio/events` (list), `/studio/events/new` (creates a draft and redirects), `/studio/events/[id]` (event manager; also hosts the wizard in "edit" mode while `status='draft'`).

### 36.1 Seven steps (BP L867: "7-step wizard"; step 5 = tiers, step 7 = publish; the step list is [TD] because BP names only these two)

| # | Step | Fields (all editable until publish) | Inline validation (shared Zod, mirrors publish blockers) |
|---|---|---|---|
| 1 | **Basics** | title, summary (≤ 240), category (6), tags (chips, kebab-case, suggestions from vocabulary), age minimum, language note omitted | title 3–120; summary required to publish |
| 2 | **Story** | description (plain text with paragraphs), FAQ (up to 8 Q/A rows), cover image (signed upload, preview, JPG/PNG/WebP ≤ 5 MB) — *no AI-assisted description (Future)* | image rules; description required |
| 3 | **Venue** | select existing venue (search by name/city; shows capacity) **or** **Add venue** (name, city, address, capacity) | venue required to publish; capacity > 0 |
| 4 | **Schedule** | starts, ends, doors (optional), **sales start/end** defaults (now → starts − 1 h), per-order max, **refund policy** (3 options with explanatory sentences) | `ends > starts`; `doors ≤ starts`; `sales_start < sales_end ≤ starts`; times in Europe/Bucharest |
| 5 | **Tickets** | event capacity (default = venue capacity), **tier table**: name, description, price (€ face), quantity, per-order max, optional tier sale window, sort; live **capacity meter** | **Σ active tier quantities ≤ min(event capacity, venue capacity)**: message "Tiers total 350; venue capacity is 300." blocks Save/Continue (BP L868); correcting to 300 passes |
| 6 | **Lineup** | add performers (search existing, or create by name + kind), role, slot time (agenda), headliner flag | ≤ 20; names unique |
| 7 | **Review & publish** | read-only summary + **publish checklist**: every blocker listed with a **Fix** link jumping to its step; green when empty; **Publish** button (owner/manager) | server runs the same checklist (`publish_event`) |

**Stepper component** (BP L438): clickable completed steps, blocks forward navigation when the **current** step has errors (Back always allowed), collapses to "Step 3 of 7" under 768 px, `aria-current="step"`, each step title announced.

### 36.2 Draft creation and autosave

- Entering `/studio/events/new` immediately **creates a draft** (`POST /api/studio/events {organization_id, title:"Untitled event"}` — title minimum is satisfied by a placeholder, recorded as `title_placeholder` blocker at publish), then redirects to `/studio/events/<id>?step=1`. This gives every later save an id/version (no "unsaved new" state).
- **Autosave:** on field blur and after 800 ms of inactivity, the client sends `PATCH /api/studio/events/:id { version, …changedFields }`; successful response updates `version` and the indicator **"Saved 14:32"**; "Saving…" while in flight; "Couldn't save — retrying" with backoff; **autosave indicator after each step** (BP L867). Navigating steps flushes pending saves first. Lenient draft validation: invalid combos are **not** persisted (the client keeps the invalid value locally and shows the inline error; the PATCH sends only fields that pass field-level validation) so the server never stores contradictory dates in a draft (DB checks also hold).
- **Optimistic concurrency (BP L756):** each PATCH carries `version`. On `409 version_conflict` the wizard shows a modal "Someone else changed this. Review the update" with **Reload latest** (refetch, merge unsaved local edits field-by-field where server value unchanged, else show a diff list) — no silent overwrite. Test with two browsers/contexts.
- **Tier saves** go to the tier endpoints (own rows, own validation); capacity meter recomputes after each save; **drafts are visible only to org readers** (RLS), never in Explore/Ask.

### 36.3 Tier management rules (BP L753–754, §18.9 guards)

| Rule | Where enforced |
|---|---|
| Σ active tiers ≤ `min(events.capacity, venues.capacity)` | trigger `ticket_types_guard` + shared Zod + publish checklist |
| `events.capacity ≤ venues.capacity` | Zod + check at save + publish blocker `capacity_exceeds_venue` |
| price ≥ €1 (R-32), quantity ≥ 1, `per_order_max` 1–20 | Zod + constraints |
| Tier sale window inside the event sales window | Zod + publish blocker |
| After the tier has orders: price **locked**; `quantity_total ≥ sold + held`; delete blocked; may be **deactivated** (releases un-protected holds, R-17) | guard trigger + `set_ticket_type_active` |
| Event after sales began: slug, venue locked; capacity can't drop below sold+held; date moves require explicit confirmation (`confirm_date_change`) and are audited; copy "Attendees will be notified" **omitted** (no email) → "The new date will show on the event page and tickets." | `events_guard` |

### 36.4 Publishing checklist (single source `lib/domain/publish-checklist.ts` ⇄ `_publish_blockers`)

Blockers (code → message → wizard step): `title_invalid`/`title_placeholder` → "Give the event a title" (1) · `summary_missing` (1) · `category_missing` (1) · `description_missing` (2) · `venue_missing` (3) · `dates_missing`, `dates_invalid`, `starts_in_past` (4) · `sales_window_invalid`, `sales_end_after_start` (4) · `capacity_missing`, `capacity_exceeds_venue` (5) · `no_active_tiers`, `tier_price_invalid`, `tier_quantity_invalid`, `tiers_exceed_capacity`, `tier_window_invalid` (5). **A cover image is recommended but not a blocker** (deterministic fallback exists, BP L760); a non-blocking "Recommendations" list shows it plus "Add a lineup".
Publish flow: **Publish** → `POST …/publish {version}` → 200 → toast + redirect to the manager page "Overview" tab with a **View event** button; the event is live at `/explore` and in Ask immediately (**Scenario 2 step 5**); 422 → checklist re-rendered with the server's blockers; 409 → version-conflict modal. Idempotent.

### 36.5 Event manager (`/studio/events/[id]`) — tabs (BP L365)

| Tab | Content |
|---|---|
| **Overview** | state badge, key facts, sales/capacity bar, public link (`/events/<slug>`) when published, "Duplicate" hidden unless `FEATURE_DUPLICATE`, "Cancel event" hidden unless `FEATURE_CANCEL_EVENT` |
| **Tickets** | tier table with sold/held/available per tier, edit (writers), activate/deactivate, add tier; capacity meter |
| **Attendees** | F12 (§37) |
| **Settings** | draft: reopens the wizard; published: editable fields per lock rules, version-guarded saves, image replace; viewers see read-only values |

### 36.6 States, authorization, edge cases

**States:** wizard step skeletons; autosave states; field errors inline (linked via `aria-describedby`); step blocked with a reason; success toast on publish; viewer sees read-only wizard with banner (and cannot reach `/new`).
**Authorization:** writes need owner/manager (handler + RLS + guards); viewer → 403/0 rows (T9); cross-org event id → 404.
**Edge cases (BP L751–757):** incomplete event saved as draft but unpublishable with named blockers · starts before sales start / sales end after start → field-level errors · tier totals vs capacity · editing after sales began · deleting an event with orders → not allowed ("Cancel the event to refund buyers" — shown only as text; cancel flow is S5) · two editors → second rejected · slug collisions → suffix · timezone entry in Bucharest time, stored UTC · past `starts_at` can be drafted but not published · duplicate tier names allowed? no → unique per event [TD] · large descriptions truncated in cards, not in storage · image upload failure → inline "Use a JPG, PNG or WebP under 5 MB" (BP L763).
**Acceptance (Scenario 2 steps 3–5, BP L867–869):** Dani creates **Spring Open Mic** (culture, **Cluj Cultural Hall**, Sat 13 Mar 2027 19:00, capacity 300); autosave indicator after every step; tiers totalling **350** are **blocked** with "Tiers total 350; venue capacity is 300."; correcting to **300** passes; the checklist lists blockers until fixed (e.g., missing description) then is empty; **Publish** succeeds; the event appears in `/explore` and Ask ("culture in Cluj") immediately; **Maya buys a ticket in another browser with no manual DB step** (Scenario 2 step 6). Two-browser edit → conflict modal.
**Tests.** T13 (unit checklist matrix + SQL parity: for each blocker a fixture produces exactly that code; **Zod ↔ SQL parity test** compares both implementations over 200 random drafts), integration (guards: price lock, capacity trigger, `status` self-publish blocked, version conflict), Playwright (Scenario 2 steps 3–6 with two contexts), keyboard path through wizard (T17), responsive/axe.
**Depends on:** F9, F1/F2 (event renders), F4 (purchase), migration 0013, storage bucket. **Order:** draft create/PATCH + guards → tier endpoints → stepper + steps 1–4 → step 5 meter → lineup → review/publish → manager tabs → image upload (cut candidate: skip image, use fallback).
**Reduction if H22 is missed (BP L953):** 4 steps (**Basics+Story**, **Schedule**, **Tickets**, **Review & publish**), manual **Save draft** button instead of autosave, **drop CSV export** (F12 list stays).

---

## 37. F12 — Attendee list and CSV export (M · Cx L · Phase P3)

**Objective.** Operations and data portability: searchable list with ticket and order state; audited export (BP L206, L871).
**Persona.** Dani, Sara (export), Mihai (view only, [OQ-A]).
**Location.** Event manager → **Attendees** tab (`/studio/events/[id]?tab=attendees`).
**Components.** `DataTable` (sortable, search, status filter chips, keyboard navigable; cards < 768 px), `StatusBadge` ×2 (ticket + order), `ExportButton`, `EmptyState`.

| Column | Source |
|---|---|
| Ticket code (mono) | `tickets.code` |
| Attendee | `tickets.attendee_name` |
| Buyer email | `profiles.email` of the order's user (PII; visible to org members per BP L676) |
| Tier | `ticket_types.name` |
| Ticket state | `tickets.status` badge (Valid / Used / Refunded / Cancelled) |
| Order | short id + `orders.status` badge (Paid / Refund required / Refunded…) |
| Ordered at | `orders.paid_at` |
| Checked in | `check_ins.scanned_at` of the `entered` row |

- **Search:** debounced 300 ms over attendee name, email, ticket code, order id prefix; **status filter** (All, Valid, Used, Refunded/Cancelled). Cursor pagination (50/page). **Auto-refresh every 5 s** while the tab is visible so a new purchase appears within 5 s (**Scenario 2 step 7**); new rows flash 250 ms.
- **Export CSV:** button (owner/manager; viewers see it disabled with tooltip "Only owners and managers can export" [OQ-A]) → `GET …/attendees.csv?q=&status=` → browser download via a plain `<a href>` (same-origin, `Content-Disposition: attachment`); filters applied to export are the active ones, header row text states the filter in the audit metadata (not in the file). **Server writes `audit_log` `export.attendees` {event_id, rows, filter, actor} before streaming.** File content rules in §21 #33 (BOM, CRLF, RFC-4180, formula-injection prefix). Empty result → file with header only.
- **Totals strip:** tickets (valid/used/refunded), checked in N (occupancy), orders.
**States.** Loading skeleton rows; Empty: "No attendees yet." (+ link to share the event if published); Error banner/retry; Viewer: no export.
**Authorization.** Org any role to list (RLS+handler); export owner/manager; cross-org 404.
**Edge cases.** refunded tickets stay listed with state; names with commas/quotes/newlines/leading `=` in CSV; 5k-row export streaming; search with diacritics; tickets of cancelled events; pagination while new rows arrive (keyset cursor stable).
**Acceptance (Scenario 2 step 7).** Maya's order appears **within 5 seconds** with ticket and order state; CSV downloads with the right columns and a matching row count; export is audited; viewer cannot export; no cross-organization rows.
**Tests.** Unit (CSV escaper incl. formula prefix, BOM/CRLF, quoting), integration (`studio_attendees` search/filter/cursor, audit row, role checks), Playwright (purchase in context B → row appears in context A ≤ 5 s; download captured via `page.waitForEvent('download')` and parsed), axe.
**Depends on:** F4/F5 (tickets), F9. **Order:** `studio_attendees` + CSV helper → API → table → polling → export.
**Cut (H22):** drop CSV export first, keep the list.

Next: **PART V — Frontend and Design** — `06-frontend-design.md` (sections 38–44).
