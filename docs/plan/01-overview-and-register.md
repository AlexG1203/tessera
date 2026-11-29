# TESSERA — IMPLEMENTATION PLAN
## PART I — Executive Implementation Overview (sections 1–8)

> Source of truth: `Next-Gen Event Ticketing Platform — Product & Technical Blueprint (1).md` (cited below as **BP**, with section numbers `§` and line numbers `L###` from the file as read on 2026-11-29).
> Reference date of the demo world: **Monday 30 November 2026**.
> Label legend used in every part: **[BP]** = explicit blueprint requirement · **[TD]** = technical decision made by this plan · **[AS]** = assumption · **[RC]** = recommendation · **[OQ]** = open question needing your confirmation.
> Cross-references: `R-nn` = entry in the Decisions Register (section 8). `F#`/`S#` = feature IDs. `T#` = blueprint test IDs. `P#` = phases.

---

## 1. Project objective

Build, from an empty repository and in 38 working hours inside a 48-hour window, a **demonstrable prototype** of Tessera (consumer app), Tessera Studio (organizer app) and Tessera Door (entry app) on **one Next.js app + one Supabase project** that:

1. Passes the three demo scenarios of BP §12 (Attendee 3 min, Organizer 4 min, Door 2 min) **twice in a row from `npm run seed:reset`**, with no manual database step.
2. Passes the P0 test gate **T1–T9** (inventory, webhooks, late payment, idempotency, Crew Plan expiry/in-flight, duplicate scan, tokens, RLS) — never cut (BP L957).
3. States honestly what is simulated (mock payments, rules-only Ask, shortened demo holds, disabled door window) with visible chips; shows offline Door, transfers, Copilot and the admin console **nowhere** (BP L959).

Out of scope for this document: writing application code. This is the execution plan an AI coding agent follows, task by task.

## 2. Product scope

### 2.1 Priority tiers (BP §6 table, scope control L938–945, with R-01 applied)

| Tier | Contents | Prototype treatment |
|---|---|---|
| **MUST (12)** | F1 Discovery · F2 Event page · F3 Availability & holds · F4 Checkout & payment · F5 Wallet & Living Ticket · F6 Door (online) · F7 Crew Plans · F8 Ask Tessera · F9 Auth & scoped permissions · F10 Studio overview · F11 Event wizard, tiers, publish · F12 Attendee list & CSV | Fully specified; every acceptance test is a phase gate |
| **SHOULD (8 in BP, 7 effective)** | S1 Promo codes · S2 Public organizer page · S3 Event duplication · S4 Referral links + channel split · S5 Event cancellation + refund queue · S6 Analytics page · S8 Map view | **Zero scheduled hours.** Start only after all MUST acceptance tests pass, from buffer H36–H38, in the BP order (S3, S2, S1, S4, S6, S8, S5) |
| **SHOULD-excluded** | **S7 Ticket transfer** | **Excluded from the prototype** by default (R-01). Design notes in Part VIII §61.7 only. Requires your approval to enter the buffer queue |
| **NICE (1)** | N1 Favorites, in-app notifications | Not built. No tables, no UI |
| **FUTURE** | Offline Door + sync, Copilot, admin console, audience mgmt, affiliate payouts, team invitation UI, waiting list/resale, wallet passes, dynamic pricing, seat maps, friend graph, all-or-nothing Crew Plans, email delivery, payouts/reconciliation reports, multi-currency/tax, stateful ticket journey, post-event recap, ticket transfer | Explicitly excluded (Part VIII §64) |

### 2.2 What is real, simulated, mocked, absent (BP L478–492, restated as an implementation contract)

| Capability | Status | Disclosure in UI |
|---|---|---|
| Inventory holds, orders, ticket issuance, entry constraint | **Real** (Postgres functions) | none needed |
| Auth, memberships, RLS | **Real** (email confirmation disabled for demo accounts) | demo banner |
| Payments | **Real in Stripe test mode** *or* **mock provider** (`PAYMENT_PROVIDER=stripe\|mock`) | chip "Mock payments" when mock |
| Refunds | Real in Stripe test / mock provider; no reconciliation reports | — |
| QR credential | **Real** signed EdDSA tokens, 60 s validity | Living Ticket footnote: "Reduces screenshot reuse; does not stop a live screen relay" |
| Door validation | **Real, online only** | no offline UI anywhere |
| Ask Tessera | **Real** model call + validation + deterministic rules fallback (`ASK_MODE=model\|rules`) | chip "Rules mode" when rules |
| Pace indicator | Plain arithmetic on seeded data | label "Target pace", never "forecast" (R-22) |
| EPS engine | **Not integrated** (R-06) | copy never says "runs on EPS" |
| Email, admin console, payouts, tax, wallet passes, friend graph, Copilot, offline Door, transfers | **Not built** | not shown |

## 3. Technical architecture summary

```
Browser (Next.js UI: Tessera / Studio / Door)
   │  fetch JSON (cookies)            │ Stripe Elements (card data never touches our server)
   ▼                                   ▼
Next.js on Vercel ── route handlers /api/* (+ minimal server actions for auth)
   │   ├─ user-scoped Supabase client  (JWT from cookie)  → RLS enforced
   │   ├─ service-role Supabase client (server only)      → transactional SQL functions
   │   ├─ PaymentProvider (stripe | mock)
   │   ├─ Anthropic SDK (server only) → Ask Tessera
   │   └─ jose (Ed25519 signer; private key server-only)
Supabase: Postgres (RLS + SQL functions + triggers + pg_cron option), Auth, Storage
Cron: expire-holds / retry-refunds / reconcile (R-09)
```

Key architectural rules **[BP]**: one deployable app; business logic in Postgres functions; no ORM; Zod on every handler; webhook is the source of truth for payment; no state derived on the client. **[TD]**: mutations covered by the API table go through route handlers (single, testable contract), server actions only for login/register/logout (R-20).

## 4. Core user journeys (implemented end to end)

| Journey | Entry | Path | Proof |
|---|---|---|---|
| Attendee single buyer (default) | `/explore` or `/ask` | event → tier + qty → hold → checkout → pay → order "confirming" → paid → wallet → QR | Scenario 1 variation (Maya, 1 × Concrete Sunrise €16.00) |
| Attendee Crew Plan (optional) | event page "Buy with friends" | plan → invite link → claim (Luca) → per-seat pay → expiry → `partially_completed` | Scenario 1 steps 4–7 |
| Organizer | `/login` → `/studio` | overview → 7-step wizard → publish → appears in Explore → bought → attendee list → CSV | Scenario 2 |
| Door | `/login` → `/door/[eventId]` | scan/paste → valid / duplicate / expired / refunded / wrong event → lookup → manual entry | Scenario 3 |

## 5. Implementation priorities (ordering principle)

1. **Transactional core first** (P1): constraints, RLS, `reserve_inventory`, `create_order`, `confirm_order`, refunds, `expire_holds`, `check_in`. Nothing else starts until T1–T4, T8, T9, T12 pass (BP L951).
2. **Single-buyer path before anything differentiating** (P2); Crew Plans reuse its functions.
3. **Organizer next** (P3) because Scenario 2 must create a purchasable event.
4. **Door** (P4) is small once `check_in` exists; **Crew Plans** (P5) is the riskiest and gets a hard cut gate at H30/H34.
5. **Ask** (P6) is isolated and degrades safely to rules.
6. **Polish and proof** (P7) never cuts T1–T9.

## 6. Main technical risks (BP L973–986 plus plan-specific)

| # | Risk | Impact | Mitigation in this plan |
|---|---|---|---|
| 1 | 12 Musts in 38 h; P1/P2/P3 are each ~20–30% under-budgeted if started cold | Slipped gates | SQL for all critical functions is specified in Part III; use near-verbatim. Design tokens/components pre-specified. Cut rules (§57) |
| 2 | Crew Plans complexity | Unreliable pillar | Gate H30; fallback shape defined; removal from demo allowed (BP L955) |
| 3 | Stripe/Anthropic outage at demo | Demo fails | `PAYMENT_PROVIDER=mock`, `ASK_MODE=rules`, chips |
| 4 | Cron cadence on Vercel Hobby (daily only) vs 90 s demo hold | Seats not released on time | Lazy expiry on read + pg_cron option (R-09) |
| 5 | Webhook crash window (insert-then-process) | Paid user, no tickets | Single-transaction `apply_payment_event` (R-13) |
| 6 | "Processing" never emitted for card payments → in-flight protection never triggers | Violates BP L255 | `begin-payment` endpoint (R-08) |
| 7 | Demo dates drift (calendar-anchored Ask queries, 7-day sales window) | Wrong results | Reset before each demo; derived query text; assertions (R-10) |
| 8 | Camera scanning unreliable | Door demo stalls | Paste field + `npm run demo:tokens` token list |
| 9 | Door clock/real clock mismatch (demo vs real time) | Wrong "this weekend" | Business calendar in Europe/Bucharest, anchored to `APP_REFERENCE_DATE` for seed only; runtime uses real now (R-10) |
| 10 | Image supply (16 covers + ~20 portraits) | Time sink | Procedural cover fallback is the default; photos optional (R-21) |

## 7. Assumptions

| ID | Assumption | Source |
|---|---|---|
| AS-1 | One developer + AI coding agent; 38 working hours + 2 h buffer inside 48 wall hours | [BP] §13 |
| AS-2 | Web-first, responsive; **no service worker / PWA install in MUST scope** (manifest optional, R-07) | [BP] L27 "responsive PWA" reconciled |
| AS-3 | EUR only, VAT-inclusive; fee = 4 % of face + €0.40 per ticket, all-in price shown | [BP] L624 |
| AS-4 | Fictional data only; demo credentials exist only in the demo environment | [BP] L842 |
| AS-5 | Supabase project on a paid or free plan with `pg_cron`, `pg_trgm`, `unaccent` extensions available | [AS] verify at P0 |
| AS-6 | Vercel Pro (or pg_cron) available for per-minute jobs (R-09) | [AS][OQ] |
| AS-7 | Display time zone is `Europe/Bucharest` for all events (all seeded cities are in Romania) | [TD] R-10 |
| AS-8 | English UI only | [AS] |
| AS-9 | Node.js **20.12.2 accepted (≥ 20.9 required by Next.js; this machine has 20.12.2, see 00-final-decisions)**; Node 22 LTS preferred if installed; npm; Next.js latest stable at project start (record the exact version in `package.json`) | [TD] |

## 8. Blueprint Consistency and Decisions Register

**How to read:** each entry lists *where* the blueprint conflicts or is silent, *why* it matters, the *recommended interpretation*, what the plan *assumes*, and whether **your approval** is needed. Entries R-01…R-06 are the six areas you flagged (A–F). R-07…R-27 are additional findings from the full consistency audit. Everything marked "Approval: **Y**" is summarized in §8.2.

### 8.1 Entries

**R-01 — Ticket transfer (S7). Approval: Y**
- Occurrences: Revision summary item 7 says transfer is "moved out" (L14); Scope table lists S7 as *Should* (L214, L943); route `/transfer/[token]` is a *Should* row (L370); buffer queue lists S7 seventh (L936); roadmap puts S7 in **V1** (L966); API table says "Ticket transfer … endpoints: Not in the prototype" (L682); schema says `ticket_transfers` is **not** in the prototype schema (L580); edge matrix "Not built" (L745); persona top task and wallet journey mention transfer (L146, L166); component list has no transfer UI.
- Conflict: classified Should (buildable in buffer) *and* excluded from schema/API/edge matrix. It cannot be built from the blueprint alone (no table, no endpoint, no state rules).
- Recommended: **Exclude from the prototype.** Treat S7 as "Should, not buildable without new design"; keep `credential_version` (already supports it).
- Plan assumes: no `ticket_transfers` table, no `/transfer/*` route, **no "Transfer" button anywhere in the wallet**, copy never promises transfer. Part VIII §61.7 documents a design sketch for later approval.
- Approval: confirm exclusion (or approve a new table + 2 endpoints + 2 h of buffer).

**R-02 — Authorization model vs `profiles.role`, signup role, staff access codes. Approval: N**
- Occurrences: stack table says "role in `profiles.role` plus organization membership" (L469); `profiles` has no `role` column (L557); detailed model forbids global roles (L553, L687); organizer journey says "Role chosen at signup" (L174); staff journey says "event-scoped access code" (L186); Door scenario logs Tudor in with email at `/login` (L882).
- Recommended: **no `profiles.role`, no signup role, no access codes.** Identity = `auth.users` + `profiles`; permissions only from `organization_members`, `event_staff`, service-only `profiles.is_platform_admin`.
- Plan assumes: `/register` creates an attendee identity only; organizations, memberships and event-staff rows are **seeded** (no organizer onboarding UI, no team-invitation UI — both Future, BP L226, L1004). Post-login redirect: memberships → `/studio` (if ≥1 org membership) → `/door/[eventId]` (if exactly one staff assignment and no org) → else `/`; several → environment switcher in the account menu. Staff authenticate with normal email/password accounts.

**R-03 — Order `failed` vs `pending`; payment attempts. Approval: N**
- Occurrences: order enum includes `failed` and state rule `pending → paid | failed | expired` (L569, L620); API webhook calls `fail_order` (L660); edge matrix: payment fails → "Payment `failed`; **order stays `pending`** until the hold ends, then `expired`" (L707); seat table: `payment_failed` → retry = "New payment attempt on the same order" (L270); `payments` unique `(provider, provider_ref)` (L571) allows several payments per order.
- Conflict: "failed payment" vs "failed order"; and what `fail_order` does.
- Recommended: **split the two concepts.** A payment attempt can be `failed`; the **order stays `pending`** so the buyer can retry until the hold ends. Order `failed` becomes a *terminal, explicit* state used only when the buyer abandons the checkout (releases the hold while an order is pending) or the order is aborted by the system before any payment succeeded. Order `expired` = hold ended with no success.
- Plan assumes: SQL functions `fail_payment(payment_id)` (payment→failed, seat→`payment_failed`, order unchanged) and `fail_order(order_id, reason)` (order→`failed`, terminal). The webhook `payment_intent.payment_failed` calls `fail_payment`. Each retry = **new `payments` row** (attempt_no + 1, new PaymentIntent, previous PaymentIntent cancelled best-effort) — keeps the payment machine strictly `requires_payment → processing → succeeded | failed → (terminal except provider-confirmed success)`.
- Extra rule: **provider-confirmed success wins**: `failed → succeeded` is allowed only from a provider success event (covers cancel-vs-confirm races). All other illegal transitions raise (T12).

**R-04 — Late payment vs terminal `expired`/`failed` orders. Approval: N**
- Occurrences: order machine says "No other transitions" (L620); late-payment rule needs `confirm_order` on orders whose hold already ended (L634) — but expiry already set them `expired` (L707).
- Recommended: amend the machine with exactly two late transitions, **only triggered by a provider-confirmed succeeded payment**: `expired|failed → paid` (note `late_confirmed`) when stock can be re-reserved, and `expired|failed → refund_required` otherwise. `pending → refund_required` (BP) is kept.
- Plan assumes: `confirm_order` accepts orders in `pending | expired | failed`. A second successful payment on an already-paid order → payment succeeded + refund reason **`duplicate_payment`** (R-24), order unchanged.

**R-05 — Hold durations. Approval: Y (demo hold scope)**
- Occurrences: checkout "10-minute hold" (L164); Crew Plan hold 15 min + one 10-min extension (L252); in-flight protection up to 10 min (L255, L633); `DEMO_HOLD_SECONDS` e.g. 90 s "to show Crew Plan expiry" (L790); scenario 1 step 7 (L854). The blueprint never says whether the demo flag affects single-buyer holds.
- Recommended: three independent settings, all server env, passed as parameters to SQL:

| Setting | Default | Applies to |
|---|---|---|
| `HOLD_SECONDS_CHECKOUT` | 600 | single-buyer holds |
| `HOLD_SECONDS_CREW` | 900 | Crew Plan holds (creation) |
| `CREW_EXTEND_SECONDS` | 600 | the single host extension |
| `PAYMENT_PROTECT_SECONDS` | 600 | in-flight protection window |
| `DEMO_HOLD_SECONDS` (optional) | unset | **overrides `HOLD_SECONDS_CREW` only** when set (e.g. 90); chip "Demo hold: 90 s" |

- Plan assumes the above. Single-buyer holds stay at 10 min even in demo (a 90 s checkout hold would make Scenario 2 step 6 fragile). Extension is not demonstrated.
- Approval: confirm the demo hold shortens Crew Plan holds only.

**R-06 — EPS integration boundary. Approval: wording only**
- Occurrences: "built on the EPS ticketing engine" (L25), "powered by EPS" (L27, L79) vs a standalone Next.js/Supabase stack (L460–476).
- Recommended / assumed: **no EPS API, SDK, data or code is used.** EPS is the brand and the long-term engine owner. UI copy: footer "Tessera — prototype by EPS" is acceptable; "built on / runs on the EPS engine" is **not** used. The README states "Standalone prototype; no EPS integration." The architecture keeps the Postgres function layer as the seam where an EPS adapter could replace `PaymentProvider`/inventory later.
- Approval: confirm footer/brand wording.

**R-07 — Offline behavior (wallet cache ≠ offline validation). Approval: N**
- Occurrences promising offline: Maya "ticket that works offline" (L145); "Cached ticket and offline-verifiable token" (L167); staff journey "sync" (L186); wallet "offline cache" (L446). Contradicted by Door online-only (L335, L741) and 60 s tokens (L320).
- Recommended: offline **Door** = not built, never shown. A 60 s token cannot be valid offline, so the wallet's "offline cache" can only mean **display of ticket metadata** (event, tier, holder, ticket code text), never a working QR.
- Plan assumes: no service worker, no PWA install flow in MUST. Optional P7 stretch (≤ 30 min): `localStorage` cache of ticket metadata; when offline the QR area shows "Connect to refresh your code" plus the **text ticket code**. No claim of offline entry anywhere. Door shows an "Offline — scanning paused" banner (BP L741) and nothing else.

**R-08 — "Payment processing" has no trigger; in-flight protection unreachable. Approval: N**
- Occurrences: protection starts when a payment is `processing` (L255, L633, L703); seat → `paying` at order creation (L267); but Stripe card payments rarely emit `payment_intent.processing`, and no endpoint marks processing (API table L651–682).
- Recommended: add `POST /api/orders/:id/begin-payment` (called by the client **immediately before** `stripe.confirmPayment` / mock submit): latest attempt → `processing`, `started_at = now()`, hold item `protected_until = now() + PAYMENT_PROTECT_SECONDS`. If the call fails, the client must not confirm the payment. Webhook `payment_intent.processing` (async methods) does the same.
- Rule for a `paying` seat/pending order whose payment is still `requires_payment` (card form open, nothing submitted): **not protected**; it is released at expiry like any other (order → `expired`, payment → `failed`, PI cancelled). A later success follows R-04.

**R-09 — Cron cadence, HTTP verb, plan limits. Approval: Y**
- Occurrences: "Vercel Cron for hold expiry" (L476), "cron marks holds expired every minute" (L706), internal routes are `POST` with "secret header" (L681), 90 s demo hold (L790).
- Facts: Vercel Cron invokes routes with **GET** and an `Authorization: Bearer $CRON_SECRET` header; Hobby plan only allows once-per-day schedules, so per-minute schedules need Pro.
- Recommended: (a) every `/api/internal/*` route exports **both GET and POST** sharing one handler, authenticated by `Authorization: Bearer ${CRON_SECRET}` (accepting the blueprint's "secret header" intent); (b) **lazy expiry**: any read of a plan/order/hold/availability calls `expire_if_due(...)` so correctness never depends on cron timing; (c) schedule: `vercel.json` every minute if Pro, **otherwise Supabase `pg_cron` calling `expire_holds()` every minute** (no HTTP needed) and Vercel Cron only for `retry-refunds`/`reconcile` daily; (d) a local `npm run jobs:tick` loop for development.
- Approval: tell me which you have (Vercel Pro vs Hobby + pg_cron). Default if unanswered: pg_cron + lazy expiry.

**R-10 — Demo dates vs calendar-anchored Ask queries; 7-day sales drift; time zone. Approval: N**
- Occurrences: all dates shift "by the same whole number of weeks" so demo queries "stay valid" (L786); but Q2 says "in January" and Q4 says "this spring" with calendar windows (L825, L827); `sold in the last 7 days` is measured from "now" (L820).
- Conflict: a shift of N weeks moves Stage Left out of January (Jan 9 + 4 weeks = Feb 6) and, for N > ~8, Midnight Run out of spring; and sales seeded "in the last 7 days" decay as real time passes.
- Recommended: (1) the seed computes shift `N = weeks between 2026-11-30 and the Monday of the run week`; **N = 0 is the supported demo configuration** (run before 2026-12-05 for Scenario 1/3; the world is designed for the week of 30 Nov). (2) For N ≠ 0 the seed writes `seed/demo-queries.generated.json` with the five queries **re-worded for the shifted calendar** (e.g., "in January" → month of the shifted Stage Left date) and the assertion step (T14/T15) uses those. (3) Seed places "last 7 days" tickets inside `[run − 5 d, run − 1 h]` so the ranking is stable for 48 h after reset. (4) Date semantics use `Europe/Bucharest`.
- Plan assumes: **run `seed:reset` within 24 h before every demo**.

**R-11 — `quantity_sold` and refunded tickets. Approval: Y**
- Occurrences: "sold counts change only in `confirm_order()` and the refund functions" (L625); seed assertion "`quantity_sold` equals count of non-cancelled tickets" (L788); Autumn Lights "1,000 sold, 12 refunded, 950 check-ins = 89 % of valid tickets" (L813) only works if refunded tickets stay in `sold` (valid = 1,080 − 12 = 1,068; 950/1,068 = 88.95 %); Velvet (L814) same.
- Recommended: **refund does not restock.** `quantity_sold` = tickets with status `valid | used | refunded`; only event cancellation (S5) would lower it (cancelled tickets are excluded). Refund functions therefore do **not** touch `quantity_sold`.
- Approval: confirm "no restock on refund" (alternative: restock + change the seed's 89 %/91 % maths).

**R-12 — Check-in data model gaps. Approval: N**
- Gaps: `result` enum has no `expired` (but the UI needs "code expired", L734); invalid/tampered tokens have no ticket, but `check_ins.ticket_id` is a FK (L575); a wrong-event ticket belongs to another event than the scanner's; `reason` is documented as manual-entry reason only.
- Recommended: `check_ins.ticket_id` **nullable**; `check_ins.event_id` = **the scanner's event**; add `detail text` (`expired`, `bad_signature`, `malformed`, `status_valid_required`…) — expired is stored as `result='invalid', detail='expired'`; the UI maps `detail` to the expired screen. Tampered/malformed tokens are stored with `ticket_id null`. Rule: unique index `(ticket_id) where result='entered'` unchanged.

**R-13 — Webhook idempotency crash window. Approval: N**
- Occurrence: "insert into `webhook_events` first, then `confirm_order`" (L538, L660). If the process dies between the two, a retry sees the row and ignores it → paid customer without tickets.
- Recommended: one SQL function `apply_payment_event()` does *insert-or-lock → apply → set `processed_at`* in **one transaction**; a duplicate is a no-op **only if `processed_at IS NOT NULL`**.

**R-14 — Endpoint and UI gaps needed to make BP state machines reachable. Approval: N**

| Added item | Why (BP reference) |
|---|---|
| `POST /api/orders/:id/begin-payment` | R-08 |
| `POST /api/orders/:id/attempts` | new payment attempt after failure (R-03; L270) |
| `POST /api/plans/:id/seats/:seatId/leave` (member declines) and `/remove` (host) | seat → `declined` / `removed` have no endpoint (L266) — **cuttable first** under H30 rule |
| `GET /.well-known/jwks.json` | "public key published by key id" (L1012) |
| `/account` page | bottom tab "Profile" and environment switcher have no route (L343) |
| `app_config` public read endpoint **not** added | flags are rendered server-side (R-16) |
| Refund-request endpoint **not** added | `requested` reason has no flow in BP (R-24) |

**R-15 — Schema gaps (all additive; no BP table removed). Approval: N**

| Change | Reason |
|---|---|
| `events.faq jsonb not null default '[]'` | F2 requires FAQ; no column exists |
| `events.search_text text` + trigger + trigram GIN | "trigram search on title and artists" (L195) but index only on title (L563) |
| `orders.hold_item_id uuid` (FK) and `orders.note text` | `confirm_order` must find the exact item; BP says note `late_confirmed` (L634) |
| `payments.attempt_no int`, `payments.failure_code text` | R-03 retries |
| `refunds.reason` + `duplicate_payment` | R-04/R-24 |
| `check_ins.detail text`, `ticket_id` nullable | R-12 |
| `profiles.email text` (copy of `auth.users.email`) | CSV export and Studio need buyer email without service-role joins |
| `tickets.code text not null unique` (format `TSR-XXXX-XXXX`) | BP requires "search by name or ticket code" (L669) and a QR text fallback (L456) but no column exists |
| `orders.hold_item_id` unique-ish FK | exact item per order (single-buyer: its item; Crew: the seat item) |
| `refunds` in-flight uniqueness on **`(payment_id, reason)`** instead of `(order_id, reason)` | two duplicate payments on one order must both be refundable |
| Draft-friendly `events`: `venue_id, category, starts_at, ends_at, capacity` nullable **only while `status='draft'`** (table CHECK) | BP wants "lenient draft validation, strict publish" (L751) but gives no nullability |
| `venues.organization_id` nullable FK | wizard-created venues are owned by an organization; seed venues are owned too |
| `app_settings(key, value)` (service-only) holding `environment = demo\|production` | makes `demo_reset()` refuse to run outside a demo database (BP L842) |
| `promo_codes` created empty in the first schema migration (S1 UI/logic later) | `orders.promo_code_id` FK needs the table; avoids a late migration |
| `events.timezone` **not** added (constant) | AS-7 |
| Deferrable FKs on the four circular links (holds↔plans, items↔seats) | create plan atomically |
| Venues: org members may INSERT; only service role UPDATE/DELETE | wizard needs a venue; BP silent (R-21) |
| `events.status='completed'` is seed-set only; no job | BP silent; Explore lists published only |

**R-16 — Navigation/route mismatches. Approval: Y (hide S-items)**
- BP top bar includes "Map" (S8) and mobile tabs include "Profile" (no route) (L343); Studio sidebar lists Orders, Analytics, Promo codes, Team (L345) but only Overview/Events exist among MUST routes (L362–365); F2 requires "link to organizer" (L196) but `/o/[slug]` is S2 (L367); organizer journey promises "AI-assisted description" (L176) and "pace vs a forecast curve" (L179) though Copilot is Future (L233).
- Recommended: navigation shows **only built destinations** (feature flags `FEATURE_MAP`, `FEATURE_ORG_PAGE`, `FEATURE_PROMO`, `FEATURE_ANALYTICS` default `false`). Organizer name is plain text until S2. No AI-assisted description. "Profile" → `/account`. Studio sidebar: Overview, Events (Attendees is an event tab).
- Approval: confirm hiding unbuilt destinations rather than showing disabled "coming soon" items.

**R-17 — Hold model rules. Approval: N**
- BP: "a single-buyer hold has one item of N tickets" (L567); `POST /api/holds` "releases the user's previous hold for the same event" (L656); "a deactivated tier cancels the hold" (L713) vs "`is_active` only blocks new holds" (L717).
- Recommended: (1) **one tier per single-buyer hold/order** (UI selects one tier + quantity); (2) creating a hold releases the user's previous *single-buyer, active* hold for that event only if it has **no processing payment**; Crew Plan holds are never touched; (3) **tier deactivation** (`is_active` true→false) blocks new holds **and releases that tier's un-protected active hold items** ("a deactivated tier cancels the hold", L713; the user sees "This ticket type is no longer on sale"); already-issued tickets are untouched (L717); items whose payment is `processing` stay protected and may still complete; a late re-reservation on a deactivated tier is refused → refund; (4) event capacity cross-check in `reserve_inventory` is defence in depth because `Σ tier totals ≤ events.capacity` is enforced at tier save/publish (L626).

**R-18 — Ask Tessera semantics. Approval: N** (decisions detail in §33)
- All-in price filter = **cheapest currently purchasable tier** (active, on sale, not sold out) ≤ max (Nocturne passes at 29.52 although Early Bird is sold out). "This weekend" = Fri 00:00–Sun 23:59:59 `Europe/Bucharest` of the next weekend strictly after the query date. "This spring" = 20 Mar–20 Jun of the next occurrence not already finished. Month names → the next occurrence of that month. City aliases + diacritic folding (Cluj → Cluj-Napoca, Constanța → Constanta). Tag vocabulary is grounded: the prompt lists existing tags/cities/categories. Filters are **hard AND** constraints; ranking tie-breaks apply among matches; widening suggestions drop constraints in order `cities → dates → price → tags`.

**R-19 — Fee, rounding, promo base. Approval: N**
- Fee per ticket = `round_half_up(price_cents × 4 / 100) + 40` cents. Promo (S1) `percent` discounts the **face subtotal** (rounded half up), `amount` discounts a flat amount, never below 0; fee is computed on **undiscounted** face (conservative). `total = subtotal + fee − discount` (check constraint L569). Verified catalog arithmetic: all 26 tiers in BP §12 satisfy `all_in = face × 1.04 + 0.40` for round face prices (e.g., 22.00→23.28, 28.00→29.52, 40.00→42.00).

**R-20 — Security layering. Approval: N**
- BP: handler re-checks membership, RLS enforces the same (L688); service role bypasses RLS for `confirm_order`, `check_in`, refunds (L690); server actions in stack (L467); CSRF check Origin (L775).
- Plan: **(a)** all money/inventory/door functions are `SECURITY DEFINER`, `REVOKE ALL FROM public, anon, authenticated`, `GRANT EXECUTE TO service_role` — clients can never call them via PostgREST; they take an explicit `p_user_id` that the handler took from the verified session. **(b)** Studio plain writes (events, tiers, event_performers) use the **user-scoped client** so RLS is the real enforcement (viewer denied by the database), with business rules in triggers/`publish_event`. **(c)** Server actions only for login/register/logout; all else is route handlers with `assertSameOrigin()`.

**R-21 — Seed/demo specifics not fixed by BP. Approval: N**
- Cluj Cultural Hall (capacity 300) = the venue record of Stage Left Comedy Night (280 ≤ 300) → "reused by Studio demo" (L816). Spring Open Mic date = **Sat 13 Mar 2027 19:00** [TD]. Display names: Maya Rusu ("Maya R." at the door), Luca Popa, Dani Marin, Sara Ionescu, Mihai Stoica, Tudor Vasile, Ioana Pop (platform admin: `ioana@eps.demo.test`, random unusable password) [TD]. Event `age_min`: clubs 18, concerts 14–16, others null except Folia (tag `family-friendly`, age_min 0) [TD]. Images: procedural cover by default (L388 fallback); real/generated images optional.

**R-22 — "Forecast band" vs "not a forecast". Approval: N**
- Component inventory says SalesChart has a "forecast band" (L437); tech table says pace is "not a forecast and not AI" (L491). Plan: the chart draws a **"Target pace" reference line/band** (linear target ±5 %), labelled "Target", never "Forecast".

**R-23 — Crew Plan details left open. Approval: N**
- Seats per plan: **2–6**, ≤ tier/event `per_order_max` [TD] (BP fallback "host + up to 3 invited", L955). All seats share the tier selected at creation. Plan `completed` when **every non-removed/non-declined seat is `paid`** and ≥ 1 paid. "Seat can be re-offered" (L266) is **not built**: removal is terminal for that seat; the host cannot add seats. Host cancel while a seat's payment is `processing`: that seat keeps its protection, then resolves normally (paid → ticket kept). Extension only while `open`, `extended = false`, and `now < expires_at`; adds `CREW_EXTEND_SECONDS` to hold and plan together. Plan link = `/plans/[uuid]` (UUID is the capability; public view exposes only seat labels + statuses).

**R-24 — Refund requests and `duplicate_payment`. Approval: N**
- BP lets members "request a refund under the event's refund policy" (L257) and defines reason `requested` (L572) but gives no endpoint/UI. Plan: **no refund-request UI/endpoint in the prototype**; the wallet shows "Refund requests are not available in this prototype." `requested` is used only by the seed (to create the refunded Nocturne ticket and the 12 + 9 refunds). New reason `duplicate_payment` is added (R-04).

**R-25 — Rate limiting. Approval: N**
- BP L761 marks it "S" (simple). Plan: in-process token bucket helper (`lib/rate-limit.ts`) per user-or-IP on `/api/ask` (10/min), `/api/holds` (20/min), `/api/tickets/:id/token` (12/min/ticket), login (10/min/IP). Documented as best-effort on serverless (per-instance). No Upstash dependency.

**R-26 — Model for Ask and the 3-second budget. Approval: Y**
- BP fixes a 3 s timeout and an unspecified model. Plan: `ANTHROPIC_MODEL` env, **default `claude-opus-5-5`** with `output_config.effort = "low"`, `maxRetries = 0`, 3 s abort. Measure p95 over 100 queries (BP L998). If p95 > 2.5 s or fallback rate > 20 %, switch to `claude-haiku-5-5` (thinking disabled, which is accepted at effort ≤ high) — **your approval needed for a smaller model.** Server-side refusal `fallbacks` are not enabled because Ask already has its own rules fallback; a refusal is handled as invalid output.

**R-27 — Design-token contrast check (BP L400 asks to verify). Approval: N**
- **Computed with the WCAG 2.x relative-luminance formula (script run during planning; re-verify in the browser at P7).** Text pairs that **pass AA (≥ 4.5:1)**: white on Terracotta 5.33 · Terracotta on Paper 4.77 · Terracotta on white 5.33 · Ink on Paper 16.84 · Ink on Sand 14.47 · secondary `#5B544C` on Paper 6.68 / on Sand 5.74 / on Studio bg 6.83 · Lapis on Paper 7.71 / on white 8.61 · Success on Paper 4.76 / on white 5.32 · Warning `#9A6200` on Paper 4.56 (barely) / on white 5.10 · Danger on Paper 5.89 / on white 6.57 · white on Lapis/Success/Warning/Danger 8.61 / 5.32 / 5.10 / 6.57.
- **Pairs that FAIL for normal text:** **Terracotta on Sand 4.10:1** and **Warning on Sand 3.92:1** (use Ink or secondary text on Sand; Terracotta/Warning on Sand only for ≥ 18 px or ≥ 14 px bold "large text" (3:1) or non-text graphics). **Disabled `#9A9288` on Paper 2.75:1** is allowed only because disabled controls are exempt, so never use it for readable content. Non-text UI components (borders, icons, focus ring) need 3:1: all pass.
- Rule for the design system (§40): semantic colors are used as **fills with white text** or as **text on Paper/white only**; a lint test (`tests/unit/contrast.test.ts`) recomputes every approved pair so token edits cannot silently break AA.

**R-28 — Scenario 3 needs a ticket for Luca that the seed does not create. Approval: N**
- Occurrences: Door step 7 "Search for Luca by name — finds Luca's ticket" and step 8 "manual entry for a guest without a working phone" (L888–889); the seed creates only "one valid Nocturne ticket for Maya and one refunded Nocturne ticket" (L789). Luca only gets a ticket if Scenario 1 was run first and he paid; after a clean reset he has none, and the lookup returns nothing.
- Recommended: the seed also creates **one valid General Admission Nocturne ticket for Luca Popa** (counted inside the 740 GA sold, so availability stays 60 left). The refunded ticket belongs to a synthetic attendee (e.g., "Radu Barbu"), `status='refunded'`, `credential_version=2`. Manual entry in step 8 targets Luca's ticket.
- Consequence: after Scenario 1, Luca has two tickets (seeded + Crew seat). Lookup returns both; manual entry is on the seeded one (distinguished by ticket code). Run `seed:reset` between scenarios when exact counts matter.

**R-29 — Checkout route for Crew Plan seats and the Door token source. Approval: N**
- Occurrences: route table has only `/events/[slug]/checkout` (single buyer, L357); Scenario 1 step 6 says "Pay as Maya — Checkout" for a plan seat (L853); Door step 3 says "Scan Maya's current ticket token" (L884) with no way to carry a token from a phone to the Door device.
- Recommended: `/events/[slug]/checkout` accepts either `?hold=<id>` (single buyer) **or** `?plan=<id>&seat=<id>` (Crew seat). No new route. For the Door demo, tokens are produced by (a) the real wallet in a second browser/phone, **or** (b) `npm run demo:tokens` which prints fresh 60-second tokens for the seeded tickets (Maya valid, Luca valid, refunded, plus an intentionally expired one signed with `iat = now − 120 s`) for pasting into the Door field. (b) is a **dev tool** that needs the signing key; it is not exposed as an HTTP route.

**R-30 — Sales-window rule contradiction. Approval: N**
- Occurrences: schema check "`sales_end_at <= ends_at`" (L563) vs edge matrix "Event starts before sales start, or **sales end after event start**: Blocked" (L752).
- Recommended: the **database** enforces the weak rule (`sales_start_at < sales_end_at`, `sales_end_at <= ends_at`) so multi-day events remain possible for non-UI writers; the **shared Zod schema and the publish checklist** enforce the stricter product rule `sales_start_at < sales_end_at <= starts_at` (blocker `sales_end_after_start`). Seeded events satisfy both.

**R-31 — Scope of door entry window. Approval: N**
- BP: "Check against `doors_at` minus 2 hours; demo flag disables" (L744), no upper bound. Plan: window = `[coalesce(doors_at, starts_at) − 2 h, ends_at + 2 h]`; outside it → result `invalid` with detail `outside_entry_window` ("Event not open for entry"). `DEMO_DOOR_ALWAYS_OPEN=true` skips the check and shows a chip.

**R-32 — Free (EUR 0) tickets are out of the prototype. Approval: N**
- BP allows `price_cents >= 0` (L565) but every flow assumes a payment: a PaymentIntent cannot be created for 0, and "no order is created without a payment attempt" (L859).
- Recommended: the **database** keeps `price_cents >= 0` (BP) but `orders.total_cents > 0` is checked, `create_order` rejects totals of 0 (`free_tickets_unsupported`), and the **publish checklist** blocks tiers with `price_cents = 0` (`tier_price_invalid`). Free/RSVP events are roadmap.

**R-33 — "Flagship" events need a column. Approval: N**
- BP: `FeaturedCard` is the "Hero for flagship events" (L426) and the seed has "16 events (3 flagship)" (L789), but `events` has no flag. Plan: `events.is_featured boolean not null default false`, **service-role-only** (excluded from the organizer column grants, so an organizer cannot feature their own event). Seeded `true` for Nocturne: Warehouse 07, Carpathian Sessions, Saltwave Festival. Events created in Studio are never featured.

**R-34 — "This weekend" at the boundary (today is Sunday 29 Nov 2026). Approval: N**
- BP defines "this weekend" as "Friday to Sunday of the next weekend after the query date; at the reference date (Mon 30 Nov) that is 4–6 Dec" (L820). It does not say what happens on a Sunday, and the day this plan was written is **Sunday 29 Nov 2026**, one day *before* the reference date.
- Recommended: **week of reference = the ISO week (Mon–Sun) containing `today + 1 day`.** Mon–Sat → the current week; Sunday → the coming week. Then `this weekend` = Fri–Sun of that week (never earlier than today). For Sun 29 Nov and Mon 30 Nov both resolve to **4–6 Dec 2026**, so the Ask demo works unchanged today and on the reference date. The **same function** computes the seed shift `N` (weeks between 2026-11-30 and the week-of-reference Monday), so Ask windows and seed dates never disagree (R-10).
- Limits: on Fri 4 Dec / Sat 5 Dec "this weekend" is still 4–6 Dec (starts at `max(Fri, today)`); from Sun 6 Dec it rolls to 11–13 Dec, where no Bucharest electronic events exist → Q1 correctly becomes an empty state. Hence R-10's rule: **run `seed:reset` within 24 h before every demo** and run the demo before Sun 6 Dec, or let the seed shift `N` weeks and regenerate the sentences.

### 8.2 Decisions that need your approval (summary)

| # | Decision | Default if you do not answer |
|---|---|---|
| R-01 | Ticket transfer (S7) excluded from the prototype | Excluded |
| R-05 | `DEMO_HOLD_SECONDS` shortens **Crew Plan** holds only | Crew only |
| R-06 | Brand wording: "prototype by EPS", no "runs on EPS engine" | As stated |
| R-09 | Cron: Vercel Pro per-minute vs Hobby + `pg_cron` + lazy expiry | `pg_cron` + lazy expiry |
| R-11 | Refunded tickets do **not** restock (`quantity_sold` keeps them) | No restock |
| R-16 | Hide unbuilt nav destinations (Map, Org page link, Promo/Analytics/Orders/Team) | Hidden |
| R-26 | Ask model default `claude-opus-5-5` (effort low); permission to drop to `claude-haiku-5-5` if p95 > 2.5 s | Opus 5.5, no downgrade |

Next: **PART II — Technical Foundation** (`02-foundation.md`, sections 9–15).
