# TESSERA — IMPLEMENTATION PLAN
## PART VIII — Optional work and roadmap (sections 61–64)

> **Nothing in this part is scheduled.** Should-have items start only from buffer time, **after `npm run proof` (T16) has passed twice** and every Must acceptance test is green (BP L922, L936). Each item is behind a `FEATURE_*` flag (default `false`, R-16), ships with its own tests, and must leave the three scenarios green. Order of attack (BP L936): **S3 → S2 → S1 → S4 → S6 → S8 → S5.** **S7 is excluded (R-01).**
> Estimates are my planning judgment, not measurements.

---

## 61. SHOULD HAVE implementation plans

### 61.1 S3 — Event duplication (L complexity · ~0.4 h · flag `FEATURE_DUPLICATE`)
- **Endpoint:** `POST /api/studio/events/:id/duplicate` — Org(owner,manager); body `{ version? }` ignored; response `201 { event }`.
- **Logic (one SQL function `duplicate_event(p_actor, p_event)`, definer):** role check; copy event as **`draft`**: new `id`, title `"<title> (copy)"`, new slug (suffix), `venue_id`, `category`, `tags`, `summary`, `description`, `faq`, `age_min`, `max_tickets_per_order`, `refund_policy`, `capacity`, `cover_url`; **dates cleared** (`starts_at, ends_at, doors_at, sales_*` = null — allowed in draft by the shape check); copy `ticket_types` (name, description, price, quantity_total, per_order_max, sort; `quantity_sold = 0`, `is_active = true`, windows null) and `event_performers` (slot times cleared). Audit `event.duplicated`. `version = 1`.
- **UI:** "Duplicate" in the event manager Overview (writers only) → toast → redirect to the wizard at step 4 (Schedule) of the copy.
- **Tests:** copy has no sold counts/orders/holds; dates null; tiers copied; viewer 403; cross-org 404; copy cannot publish until dates set (T13 blockers).

### 61.2 S2 — Public organizer page (L · ~0.5 h · `FEATURE_ORG_PAGE`)
- **Route:** `/o/[slug]` (public, `(public)` shell). **Data:** `organizations` (name, description, logo) + upcoming published events (via `search_events` with an `organization` parameter added **only when this flag is on** — new migration `fn_search_events_org`, or a direct RLS read: `events where organization_id=… and status='published' and ends_at>now()`).
- **UI:** header (logo tile or initials), description, upcoming events `EventCard` grid, empty state "No upcoming events."; JSON-LD `Organization` optional. Event page organizer name becomes a link when the flag is on (R-16).
- **Not included:** followers, newsletters (Future).
- **Tests:** only published events; draft/other org absent; 404 for unknown slug; axe.

### 61.3 S1 — Promo codes (M · ~1.0 h · `FEATURE_PROMO`)
- **Tables:** `promo_codes` exists (migration 0003). **Studio:** `/studio/events/[id]/promo` (owner/manager; viewers read) — table + create/toggle; `POST/PATCH /api/studio/events/:id/promo` (RLS writes; `used_count` excluded from column grants). Fields: `code` (case-insensitive unique per event), `kind` (`percent` 1–100 / `amount` cents), `value`, `max_uses`, `valid_from`, `valid_to`, `is_active`.
- **Buyer:** promo field on checkout; `POST /api/promo/validate { event_id, code }` (rate-limited 10/min, BP L761) returns a **non-binding preview** `{ discount_cents, reason? }` — reasons: `unknown`, `expired`, `not_started`, `limit_reached`, `inactive`. **The binding check is inside `_create_order_for_item`** (BP L714): `select … from promo_codes where event_id=… and lower(code)=lower($1) for update` (lock order: after tier lock **L1**, before L3 — **update the lock-order table to L1.5** when building) → validate window/active/limit → `discount = percent: round_half_up(subtotal × v/100)` or `amount: min(v, subtotal)` (R-19) → `used_count += 1` → order stores `promo_code_id`.
- **Used-count release rule (decision needed when building):** a code is consumed at order creation; when the order never pays (`expired|failed`) the count is **decremented** by the same function that expires the order (inside `_release_item`), guarded by `promo_code_id is not null`. Simpler alternative: consume at `paid` — **recommended**, because it needs no release path and honours `max_uses` at payment (a rare oversubscription by ≤ in-flight orders is acceptable and documented). Pick one before coding.
- **Seed:** `STAGE10` (10 %) on Stage Left (already in §45.2).
- **Tests:** T11 promo cases (percent rounding, amount cap, never negative total — still `> 0`, R-32), concurrent redemption of the last use, expired/limit, `total = subtotal + fee − discount` check, viewer cannot create.

### 61.4 S4 — Referral links and channel split (M · ~0.8 h · `FEATURE_REFERRAL`)
- **Capture:** middleware-free: the event page reads `?ref=code` (≤ 40 chars `[a-z0-9_-]`), stores it in `sessionStorage` + a first-party cookie `tsr_ref` (30 days, SameSite=Lax, **not** httpOnly because the client sends it explicitly); `POST /api/orders` body `source` ← stored value (already supported, §21 #6) → `orders.source`.
- **Studio:** channel breakdown (orders and revenue by `source`, `direct` when null) on the event Overview and in S6.
- **Tests:** ref persists through login redirect; invalid refs dropped; breakdown sums equal totals.

### 61.5 S6 — Analytics page (M · ~1.0 h · `FEATURE_ANALYTICS`)
- **Route/API:** `/studio/analytics`, `GET /api/studio/analytics?org=&event=` (Org any) → `studio_analytics` SQL: **funnel** = *holds created → orders created → orders paid* (derived from `inventory_holds`, `orders`; **page views are not tracked in the prototype**, so no "visitors" step; label it "Checkout funnel"), **revenue per tier** (paid orders × items), **channel split** (S4). Recharts bar/line; same data-table fallback as the sales chart.
- **Tests:** numbers equal seed recomputation; org isolation.

### 61.6 S8 — Map view (M · ~1.0 h · `FEATURE_MAP`)
- **Deps:** `leaflet`, `react-leaflet`, `@types/leaflet` (installed only now). Client-only (`dynamic(..., { ssr: false })`). Tiles `https://tile.openstreetmap.org/{z}/{x}/{y}.png` with attribution; **CSP `img-src` must add `https://tile.openstreetmap.org`**; respect the OSM tile usage policy (fine for a demo; identify with the default referrer; no heavy prefetch).
- **UI:** `/explore` toggle List | Map; markers from venue `lat/lng` (seeded approximate city-centre points); marker popup = compact `EventCard`; selecting a marker highlights the list item; filters apply identically (same URL state); keyboard-accessible list remains the primary path (map is supplementary; `aria-label`s on markers).
- **Tests:** markers count equals filtered events with coordinates; no network failure breaks the list (tile errors ignored).

### 61.7 S5 — Event cancellation and refund workflow (H · ~2.0 h · `FEATURE_CANCEL_EVENT`; last in the queue, needs the most care)
- **Endpoint:** `POST /api/studio/events/:id/cancel { version, confirm: true }` — **owner/manager**, `ConfirmDialog` ("Cancel this event? All tickets will be cancelled and buyers refunded.").
- **SQL `cancel_event(p_actor, p_event, p_version)` (one transaction):** role + version check → lock event → **lock all tiers (id order, L1)** → lock plans of the event's holds (L2) → release **un-protected** active hold items (reason `event_cancelled`, added to the allowed `released_reason` set) and mark plans `cancelled` → set `events.status='cancelled'`, `cancelled_at` (inside `app.publishing='on'`) → for each paid order: tickets `valid → cancelled` with `credential_version + 1` (a `used` ticket stays `used`; document: attended tickets are not auto-refunded), **order `paid → cancelled`** and a refund row `queued` reason `event_cancelled` for the **full payment amount** (`request_refund` logic; unique `(payment_id, reason)`), `quantity_sold` decremented by the cancelled tickets (**the only place R-11 allows lowering it**, keeps assertion A1 in the non-cancelled form) → audit `event.cancelled` `{orders, tickets, refunds}`.
- **State-machine additions (T12 must be updated in the same change):** order `cancelled → refunded` (set by `_finish_refund` for reason `event_cancelled`); hold item release reason `event_cancelled`.
- **In-flight payments at cancel time:** protected items keep protection; on success the late rule finds the event `cancelled` → **refund `late_payment_no_stock`/`event_cancelled`** (event not `published` fails the re-reserve condition, §18.5 step 7), never an issued ticket.
- **Buyer UX:** wallet banner "Event cancelled — refund in progress" (BP L743); event page cancelled banner; order page `refund_in_progress`/`refunded`; Door refuses cancelled tickets (`refunded` result with detail `cancelled`).
- **Studio:** event badge `Cancelled`, refund progress counts, `needs_manual` banner (already built, §24.1). **No e-mail** (not built).
- **Tests:** all paid orders get exactly one refund; retries/backoff reuse T10 machinery; Door rejects cancelled tickets; idempotent second cancel; viewer 403; concurrent purchase during cancel → either completes before (then cancelled+refunded) or fails with `event_not_on_sale`.

### 61.8 S7 — Ticket transfer: **EXCLUDED (R-01) — design sketch only, for a future approval**
Required additions if ever approved: table `ticket_transfers(id, ticket_id, from_user, to_user null, token_hash, status ∈ pending|accepted|cancelled|expired, expires_at, created_at)`; endpoints `POST /api/tickets/:id/transfer` (owner; creates link; **does not** change ownership), `POST /api/transfer/:token/accept` (signed-in recipient), `POST …/cancel`; SQL `accept_transfer` (lock ticket; require `status='valid'` and a pending unexpired transfer; set `owner_id`, `attendee_name`, **`credential_version + 1`** so the old QR dies immediately, status `accepted`, audit); route `/transfer/[token]`; wallet "Transfer" button; **invariant I-20 (`owner_id` = order buyer) must be rewritten**; tests for double-accept races, old-QR rejection, transfer of used/refunded tickets, self-transfer. Estimated ~2 h. **Do not build without your explicit approval** (R-01).

---

## 62. NICE TO HAVE

| ID | Feature | Status | If ever built |
|---|---|---|---|
| N1 | Favorites; in-app notifications | **Not built, no tables, no UI, no route** (BP L215 "none") | `favorites(user_id, event_id, created_at)` + save toggle on `EventCard` (BP L425 mentions a "save toggle": **the toggle is not rendered in the prototype**); `notifications(id, user_id, kind, payload, read_at)` + bell menu |

## 63. FUTURE ROADMAP (not part of the prototype — BP L231–233, L945, L961–968)

Offline Door mode and multi-scanner sync (manifest rules BP L645 recorded) · Organizer Copilot and forecasting · admin console (`(admin)` group stays empty) · audience management and campaigns · affiliate payouts · team invitation UI · waiting list and face-value resale · Apple/Google Wallet passes · dynamic pricing · seat maps · friend graph · all-or-nothing Crew Plans (authorize-then-capture) · real email delivery · payouts and reconciliation reports (Stripe Connect) · multi-currency and tax/VAT engine · stateful ticket journey and post-event recap · **ticket transfer (V1, S7)** · refund-request flow with policy engine · public API/webhooks · personalization.

**Seams the prototype leaves for them (no code now, only design hooks):** `credential_version` (transfer/revocation) · `PaymentProvider` interface (Connect/other PSPs) · `check_ins.detail/method` (offline sync conflicts) · `refunds.reason` enum extensible by migration · `organization_members.role` + `profiles.is_platform_admin` (admin console) · `events.faq/tags` (SEO pages) · `webhook_events` (provider-agnostic) · seed `world.ts` (replace with EPS anonymized aggregates, BP L1001).

## 64. Explicit exclusions from the prototype (and how accidental inclusion is prevented)

| Excluded | Guard against accidental inclusion |
|---|---|
| Ticket transfer (S7) and `/transfer/*` | no route folder; no table; no wallet button; test `tests/unit/scope-guard.test.ts` fails if `src/app/**/transfer*` exists or any UI string matches `/transfer/i` outside docs |
| Admin console and `/admin` | `(admin)` group exists **empty**; the scope-guard test fails if `src/app/**/admin*/page.tsx` exists |
| Offline Door, manifests, service-worker scanning | no `sw.js`, no `manifest` download endpoint; scope-guard greps for `serviceWorker`, `indexedDB` in `src/features/door`; the wallet's optional metadata cache (R-07) lives in `localStorage` only and is never read by Door |
| Organizer Copilot, AI event descriptions, forecasts | no endpoint; the pace card says "Target pace" (R-22) |
| Real email/SMS | no provider dependency; copy never says "we emailed you" |
| Real payouts, tax engine, multi-currency | `currency = 'EUR'` CHECK; prices VAT-inclusive text |
| Refund-request UI, partial refunds, refund policy engine | refund creation only through `request_refund` (seed/S5) and late-payment paths |
| Team invitation UI, organizer onboarding | memberships seeded only; `/register` creates attendees |
| Audience management, campaigns, affiliate payouts, friend graph | no tables |
| Seat maps, dynamic pricing, waiting list/resale, wallet passes | none |
| Host-pays-all / all-or-nothing Crew Plans, plan-level refunds, extensions beyond one | `crew_plans.extended` is a boolean; no plan-level refund function |
| EPS engine integration | no EPS client; README states standalone (R-06) |
| Non-card payment methods, 3-D Secure redirects | `allow_redirects:"never"` |
| Notifications, favorites (N1) | no tables |

The **scope-guard test** (`tests/unit/scope-guard.test.ts`) is cheap (file-system and string checks) and blocks P7: it keeps the prototype honest as the code grows.

Next: **`10-traceability-and-audit.md`** — the final consistency audit of this plan and the Blueprint-to-Implementation Traceability Matrix.
