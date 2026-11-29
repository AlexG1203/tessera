# TESSERA — IMPLEMENTATION PLAN
## PART VII-A — Delivery: 48-hour schedule, critical path, parallelism, cut criteria (sections 54–57)

> **Honesty note on the numbers.** Task durations below are **my planning judgment** (AI-agent generation + your review + debugging), **not measurements**. They exist so the plan can be stress-tested against the blueprint's budget and so cut decisions are made on schedule rather than in panic. **Re-calibrate at H8** (see §54.2): replace my numbers with your measured velocity and re-run the cut ladder.
> Task type codes: **S** = on the sequential critical path · **P** = can run in parallel with its neighbours · **A** = delegable to an AI coding agent (you review the diff and the tests) · **M** = manual configuration / external credentials · **V** = manual verification by a human.
> Hours are working hours (H0 = start). Baseline = BP §13: P0 2 h · P1 6 h · P2 8 h · P3 6 h · P4 3 h · P5 5 h · P6 2 h · P7 4 h · buffer 2 h = **38 h**.

---

## 54. Detailed 48-hour schedule

### 54.1 Is the budget realistic? (critical evaluation)

Summing the task lists in §54.3 (serial, i.e., if one thing happened at a time):

| Phase | BP budget (h) | Serial task sum (h, my judgment) | Gap | Main reason |
|---|---|---|---|---|
| P0 Setup | 2.0 | 3.1 | +1.1 | accounts, Supabase/Vercel linking and font/token work are not parallel for a single human |
| P1 Transactional core | 6.0 | **12.8** | **+6.8** | 22 SQL functions, 3 guard-trigger sets, ~65 RLS policies, 8 test files with real concurrency, auth |
| P2 Attendee flow | 8.0 | 10.5 | +2.5 | 10 screens + payment layer + seed history + Stripe wiring |
| P3 Studio | 6.0 | 8.2 | +2.2 | 7-step wizard with autosave/version conflicts is the heaviest UI in the product |
| P4 Door | 3.0 | 4.0 | +1.0 | camera scanning is a time sink; paste path is quick |
| P5 Crew Plans | 5.0 | 6.1 | +1.1 | SQL is specified, but 16 acceptance tests + two-context e2e take time |
| P6 Ask | 2.0 | 2.8 | +0.8 | model call is small; dates/rules/ranking tests are the work |
| P7 Polish & proof | 4.0 | 5.9 | +1.9 | three e2e scenarios twice from reset + responsive + a11y |
| **Total** | **36.0** (+2 buffer) | **53.4** | **+17.4** | |

**Verdict.** At *serial* speed the scope is about **1.5× the blueprint's budget**; the blueprint's own risk table says "tight" (BP L976) and this arithmetic agrees. The scope is **reachable only if all four of these hold**:
1. **Parallelism ≥ ~1.4×**: agents write independent files at the same time while you review/verify (§56). P1 is the exception — its SQL is order-dependent, so P1 is where the budget is most likely to slip (my expectation: **8–9 h, not 6**).
2. **The SQL and test specifications in Part III are used nearly verbatim** (they were written for exactly this reason). Re-designing them in flight would add hours.
3. **Cuts are triggered by the clock, not by hope** (§57). I would **not** plan on delivering the *full* feature depth of every Must item; I would plan on delivering **the full transactional core and all three scenarios**, and treat Crew Plans depth, wizard depth, camera scanning and CSV as the elastic items.
4. **Fatigue is managed.** BP counts 38 working hours inside 48 wall hours, leaving ~10 h for sleep, meals and interruptions (BP L922). That is **two very short sleeps (~3.5–4.5 h) and almost no meal time**. My calculation for a realistic single-person day gives **~34–36 working hours** unless the agent works while you rest. Hence the recommendations below.

**Most credible execution strategy inside the same 48-hour deadline** (what I would actually do):
- **Front-load correctness while you are fresh.** Do P0 and P1 in the first work block; take the first sleep **after the P1 gate (T1–T4, T9) has passed and been tagged `p1-gate`**, never in the middle of a half-built SQL function.
- **Let the agent work unattended on test-gated tasks** while you eat or sleep (§56.3): tasks whose completion is decided by an objective pass/fail test (CP-01…CP-15 once the SQL spec is in place, seed v2, responsive/a11y fixes, CSV, Door UI against fixture tokens). **Never** leave unattended edits to `supabase/migrations` of P1 (guard: §56.3).
- **Pre-commit to the cut ladder in §57** so nobody debates scope at 3 a.m.
- **Measure velocity at H8** and move the cut checkpoints by the measured delay instead of discovering the slip at H22.
- **Do not schedule Should-have items at all** until `npm run proof` (T16) passes twice; the buffer is for **failures in the proof**, not for features. (If the proof is green early, the buffer queue in §54.12 applies.)

If you cannot work more than ~30 h in the window, apply **cut rung 1–4 immediately** (§57.2) instead of waiting for H22.

### 54.2 Velocity check (H8)

At the P1 gate compute `ratio = measured_hours_P0P1 / 8`. If `ratio ≤ 1.0` keep the schedule. If `1.0 < ratio ≤ 1.5` shift every later checkpoint by `(ratio−1) × remaining_hours` and apply cut rungs 1–3 now. If `ratio > 1.5` apply rungs 1–6 now and tell the audience (README "Known limits") which pillars are reduced. The coding agent must record actual start/finish times in `docs/progress.md` at every task (one line each) so this arithmetic is possible.

### 54.3 Phase plans

Common to every phase: **Gate command** `npm run gate -- p<N>` (runs exactly the blocking test IDs of §53, prints PASS/FAIL per ID); **Definition of Done** = gate green + `npm run typecheck && npm run lint` clean + `git tag p<N>-gate` + one line in `docs/progress.md`.

---

#### P0 — Setup (H0–H2; budget 2 h; task sum 3.1 h; critical-path ≈ 2.2 h with parallel agents)

**Objective.** A deployed, styled page; Supabase connected; secrets only server-side; test and seed scaffolding ready.
**Features.** Foundations of F9 (auth clients) and the design system. **Depends on:** nothing.

| ID | Task (min) | Type | Files / modules | Output |
|---|---|---|---|---|
| P0.1 | Accounts: GitHub private repo, Supabase project (+ extensions `pg_trgm, unaccent, pgcrypto, pg_cron`; confirm-email OFF), Vercel project, empty Stripe/Anthropic accounts (15) | M, P | — | refs, URLs, keys in a password manager |
| P0.2 | `create-next-app`, shadcn init, commit (20) | A, S | repo root (§11.1) | app boots on :3000 |
| P0.3 | Deps, tsconfig strictness, ESLint (`no-restricted-imports`, emoji rule), Prettier, `package.json` scripts, `.env.example`, `.gitattributes`, `docs/progress.md` (30) | A, S | `package.json`, `eslint.config.mjs`, `.env.example` | `npm run lint`/`typecheck` pass |
| P0.4 | Tokens (`globals.css` §40.1), fonts, `Logo`, `Icon`, `Money`, `Button/Input/Card/Badge/StatusBadge/Skeleton/ErrorBanner/EmptyState/DemoChip/DemoBanner/Stepper/ConfigProvider`, a `/` placeholder showing tokens + chips (40) | A, P | `src/app/globals.css`, `src/app/layout.tsx`, `src/components/**` | a styled page |
| P0.5 | `supabase init/start`, `config.toml`, `lib/config/env.ts` + `public-config.ts`, three Supabase clients, `proxy.ts`, `check:env` script (30) | A, P | `src/lib/config/*`, `src/lib/supabase/*`, `proxy.ts`, `scripts/check-env.ts` | env fails fast on missing keys |
| P0.6 | Link Vercel + Supabase, set env vars (server-only vs public), deploy `main`; verify the page is live and `NEXT_PUBLIC_*` contains no secrets (25) | M, S | Vercel dashboard | **deployed styled page** |
| P0.7 | Migrations logical 0001–0002 (extensions, `app_settings`, `app_env/app_now/app_error/fee_cents/short_name/gen_ticket_code/audit`, profiles + trigger, orgs, members, `is_org_member`); `scripts/gen-qr-keys.ts`; apply to local and cloud (`db:push`); insert `app_settings('environment','demo')` (25) | A, P | `supabase/migrations/*`, `scripts/gen-qr-keys.ts` | `select app_now()`, `fee_cents(2800)=152` |

**Database:** 0001–0002 only. **API:** none. **Frontend:** W0 components. **Testing:** `tests/helpers` skeleton deferred to P1; a smoke test that `fee_cents(2800) = 152` (unit + SQL).
**Parallel groups:** {P0.1 ∥ P0.2}; then {P0.4 ∥ P0.5 ∥ P0.7} (three agent sessions or three sequential agent runs while you do P0.6 prep).
**Acceptance (BP L928):** a styled page is deployed; Supabase connected; secrets only in server environment (`X8` bundle scan, run manually here).
**Risks / blockers:** Docker Desktop not running or WSL2 issues (fallback: cloud-only Supabase project for tests — slower); `create-next-app` flag drift (use prompts); Supabase region/latency; extension not available on plan (replace `pg_cron` by lazy expiry only, R-09).
**Cut if late:** skip optional CI, skip `Logo` polish, defer `DemoBanner`; **never** skip `env.ts` validation or bundle-scan rule.

---

#### P1 — Transactional core (H2–H8; budget 6 h; task sum 12.8 h; expected 8–9 h wall) — **the phase that decides the project**

**Objective.** Schema, constraints, RLS, inventory/orders/payment/refund functions, auth with memberships, token signing — proven by tests T1–T4, T8(unit), T9, T12.
**Features.** F3 (backend), F9, backend of F4/F5. **Depends on:** P0.

| ID | Task (min) | Type | Files / modules | Output / check |
|---|---|---|---|---|
| P1.1 | Migration 0003: venues, performers, events (+ shape/date checks, version/search_text/guard triggers), event_performers, ticket_types (+ guard), promo_codes, event_staff + RLS helper functions (50) | A, S | `supabase/migrations/*_catalog.sql` | CHECK table-driven tests |
| P1.2 | Migration 0004: holds, hold items, crew plans/seats incl. deferrable circular FKs, `tier_held` (30) | A, S | `*_inventory_crew.sql` | circular insert test |
| P1.3 | Migration 0005: orders, order_items, payments, refunds, webhook_events (25) | A, S | `*_commerce.sql` | constraints test |
| P1.4 | Migration 0006: tickets (+`seq`), check_ins (+partial unique), audit_log (+immutability) (20) | A, S | `*_tickets_entry_audit.sql` | `check_ins_one_entry` test |
| P1.5 | Test infrastructure: vitest config, `tests/helpers/{db,factories,clock,auth}.ts`, `runConcurrently`, `withNow`, `gate` script (40) | A, **P** (start once P1.1 compiles) | `tests/helpers/*`, `vitest.config.ts` | helpers used by every test |
| P1.6 | Migration 0007 (`_lock_tiers`, `reserve_inventory`, `_release_item`, `release_hold`, `expire_hold(s)`, `_refresh_hold_status`, lazy hooks, `get_availability`) + **T1** (a–e) + **X2** (60) | A+V, S | `*_fn_reserve_release.sql`, `tests/integration/inventory.test.ts` | **T1 green** |
| P1.7 | Migration 0008 (`_create_order_for_item`, `create_order`, `create_payment_attempt`, `set_payment_provider_ref`, `begin_payment`, `fail_order`) + **T4** (45) | A+V, S | `*_fn_orders.sql`, `tests/integration/orders.test.ts` | **T4 green** |
| P1.8 | Migration 0009 (`apply_payment_event`, `_on_payment_*`, `_issue_tickets`) + **T2, T3** (80) — **read every line yourself** | A+V, S | `*_fn_payment_events.sql`, `tests/integration/{orders-webhooks,late-payment}.test.ts` | **T2, T3 green** |
| P1.9 | Migration 0010 (refund functions) + T10 skeleton (30) | A, S | `*_fn_refunds.sql` | T10 may finish later |
| P1.10 | `enforce_*_transition` triggers + `lib/domain/state-machines.ts` + **T12** parity test (40) | A, **P** after P1.8 | migration `*_transitions.sql`, `src/lib/domain/state-machines.ts`, `tests/unit/state-machines.test.ts` | **T12 green** |
| P1.11 | Migration 0014: `demo_reset`, `invariant_violations()` (25) | A, P | `*_demo_reset.sql` | probe clean after tests |
| P1.12 | Migration 0015: revokes, grants, **all policies**, column grants, guard triggers (55) | A+V, S | `*_rls_and_grants.sql` | all tables RLS-enabled |
| P1.13 | **T9** RLS matrix (26 rows) + `security-grants.test.ts` + migration lint (X9) (60) | A+V, S | `tests/integration/{rls,security-grants}.test.ts` | **T9 green** |
| P1.14 | `lib/api/*` (handler, errors, pg-errors, origin, rate-limit, request-id) (35) | A, **P** | `src/lib/api/*`, `src/lib/db/pg-errors.ts` | handler used by all routes |
| P1.15 | Auth: `registerAction/loginAction/logoutAction`, `safeNext`, `resolveDestination`, `requireUser/Org/Staff`, minimal `/login` `/register` (45) | A, **P** | `src/lib/auth/*`, `src/features/auth/*`, `src/app/(public)/login|register` | login for seven identities (after P1.17) |
| P1.16 | `lib/tokens/{keys,sign,verify,jwks}` + **T8 unit** (+ property mutation test) (35) | A, **P** | `src/lib/tokens/*`, `tests/unit/tokens.test.ts` | **T8 (unit) green** |
| P1.17 | **Seed v1**: guards, users (7 identities), orgs/memberships/staff, venues, performers, events + tiers (no history) via `world.ts` (50) | A, **P** after P1.12 | `scripts/seed/{index,world,dates,prng,users}.ts` | seven logins work; A3/A7 subset |
| P1.18 | Gate run (`gate p1`), fix failures, tag `p1-gate`, velocity calc (H8 check) (45) | V, S | — | **gate green** |

**Database:** logical 0003–0010, 0014, 0015 (all critical SQL). **API:** none public yet (handler foundation only). **Frontend:** login/register only.
**Order (S chain):** P1.1 → P1.2 → P1.3 → P1.4 → P1.6 → P1.7 → P1.8 → P1.12 → P1.13 → P1.18. **Parallel side-streams:** P1.5 (after P1.1), P1.9/P1.10/P1.11 (after P1.8), P1.14/P1.15/P1.16 (from H3, independent of SQL), P1.17 (after P1.12).
**Acceptance (BP L929):** **T1, T2, T3, T4, T8, T9, T12** pass; `invariant_violations()` empty after each; X2, X9 pass; seed v1 loads; seven identities log in and land per §34.3.
**Definition of Done:** gate green; `p1-gate` tag; **P1 migrations frozen** (§56.3).
**Risks / blockers:** lock/deadlock subtleties (→ X1 later); PostgREST exposing a definer function (→ T9 grants test); `auth.users` trigger behaviour in local stack; timezone/DST mistakes in helpers; **agent drift** between SQL and TS state tables (→ T12 parity).
**What can block:** any red T1–T4/T9. **Cut rule (BP L951):** *stop all feature work until they pass*; the delay is taken from Crew Plans and Ask first.
**Cut if late (within P1):** defer P1.9 refund functions' backoff details (keep `request_refund`+`claim_refunds` minimal) and T10 to P2; defer P1.15 pages to P2; **never** defer P1.6–P1.8, P1.12–P1.13.

---

#### P2 — Attendee flow (H8–H16; budget 8 h; task sum 10.5 h)

**Objective.** A visitor discovers, selects tickets, pays (mock first, Stripe next), sees confirming then paid, and opens a rotating-QR ticket.
**Features.** F1, F2, F4, F5 (+ UI of F3). **Depends on:** P1 gate.

| ID | Task (min) | Type | Files / modules |
|---|---|---|---|
| P2.1 | `search_events` SQL (0013a), `lib/db/events.ts`, `GET /api/events`, tests (published-only, filters, price semantic) (50) | A, S | `*_fn_search_events.sql`, `src/lib/db/events.ts`, `src/app/api/events/route.ts`, `src/lib/schemas/events-query.ts` |
| P2.2 | Shells: `NavBar`, `BottomTabs`, footer, `EventCard`, `FeaturedCard`, `CoverImage` (procedural fallback), `usePolling`, `useServerClock` (50) | A, P | `src/components/shared/*`, `src/features/discovery/components/*`, `src/app/(public)/layout.tsx` |
| P2.3 | `/explore` + `FilterPanel/Sheet` + URL state + cursor paging (50) | A, P | `src/app/(public)/explore/*`, `src/features/discovery/*` |
| P2.4 | `/` home: hero, rails, ask-bar stub (40) | A, P | `src/app/(public)/page.tsx` |
| P2.5 | `GET /api/events/:slug`, event page, `TicketTierCard`, `QuantityStepper`, sticky bar, live availability refresh (60) | A, S | `src/app/(public)/events/[slug]/*`, `src/features/event/*` |
| P2.6 | `POST /api/holds`, `DELETE /api/holds/:id`, hold flow, login `next` restore, `HoldTimer`, sold-out loser UX (45) | A, S | `src/app/api/holds/*`, `src/features/checkout/*` |
| P2.7 | Payment layer: `provider.ts`, `mock.ts`, `index.ts`, `events.ts`; `POST /api/orders`, `GET /api/orders/:id` (+`ui_state`), `begin-payment`, `attempts`, `POST /api/mock/pay` (60) | A+V, S | `src/lib/payments/*`, `src/app/api/orders/*`, `src/app/api/mock/pay/route.ts` |
| P2.8 | Checkout page, `CheckoutSummary`, `MockCardForm`, order page with polling states, check-draw animation (60) | A, S | `src/app/(account)/events/[slug]/checkout/*`, `src/app/(account)/account/orders/[id]/*`, `src/features/checkout/*` |
| P2.9 | `POST /api/webhooks/stripe`, `lib/payments/stripe.ts`, Elements wiring; **M:** Stripe keys, `stripe listen`, webhook endpoint, one real test-mode purchase (55) | A+M+V, S | `src/lib/payments/stripe.ts`, `src/app/api/webhooks/stripe/route.ts` |
| P2.10 | `GET /api/tickets`, `GET /api/tickets/:id/token`, `/api/jwks`, wallet list, ticket screen, `QRTicket`, `useTicketToken`, `CountdownRing` (55) | A, S | `src/app/api/tickets/*`, `src/app/(account)/account/tickets/*`, `src/features/wallet/*` |
| P2.11 | **Seed v2**: `history.ts` via direct `pg`, Maya/Luca/refunded tickets, velocity curve, last-7-day quotas (60) | A, **P** (own stream, long-running) | `scripts/seed/{history,checkins}.ts` |
| P2.12 | Tests X3, X4, X10, X12; walk Scenario 1 steps 1, 3, 6, 8 + single-buyer variation with mock; Stripe card `4242…` once (45) | V, S | `tests/integration/*` |

**Database:** `search_events` (0013a). **API:** #1, #2, #4–#11, #19–#21 of §21.2. **Frontend:** W1 components. **Testing:** X3, X4, X10, X12 + manual walk.
**Order:** P2.1 → (P2.2 ∥ P2.3 ∥ P2.4) → P2.5 → P2.6 → P2.7 → P2.8 → **H14 checkpoint (mock checkout end to end)** → P2.9 → P2.10; P2.11 runs in a separate stream from the start of P2 and must finish before the Scenario 1 walk.
**Acceptance (BP L930):** Scenario 1 steps 1, 3, 6, 8 and the single-buyer variation work with the mock provider; order page shows confirming → paid with no manual refresh.
**DoD:** gate P2 green; Stripe path verified manually once **or** mock-only chip shipped and recorded in `docs/progress.md`.
**Risks:** Stripe Elements/keys/webhook config consumes time (BP H14 rule); `client_secret` replay; mock/real divergence (→ X4); seed v2 slowness (use direct pg, batch 100); image/performance.
**Cut if late:** (H14) mock-only payments with chip; Home rails reduced to 2; drop FEW-LEFT badge, parallax; no recommendation chips. **Never:** hold UX, order-page confirming state, wallet.

---

#### P3 — Tessera Studio (H16–H22; budget 6 h; task sum 8.2 h)

**Objective.** Dani can see sales, create and publish an event that is immediately purchasable, see attendees and export CSV; Mihai is read-only.
**Features.** F10, F11, F12. **Depends on:** P1 (RLS, guards), P2 (purchase flow for Scenario 2 step 6).

| ID | Task (min) | Type | Files / modules |
|---|---|---|---|
| P3.1 | Migration 0013: `publish_event`, `_publish_blockers`, `set_ticket_type_active`, `studio_overview`, `studio_recent_orders`, `studio_attendees`, `studio_refund_alerts`, storage bucket; T13 SQL half (60) | A+V, S | `*_fn_studio.sql`, `tests/integration/studio.test.ts` |
| P3.2 | `(studio)` layout, `Sidebar`, org switcher, role chip/view-only banner, events list (40) | A, P | `src/app/(studio)/*`, `src/features/studio/shell/*` |
| P3.3 | Overview: `KpiCard`, `SalesChart` (Recharts, target band), `PaceCard`, recent orders, refund banner; `lib/domain/pace.ts` + unit tests (55) | A, P | `src/app/(studio)/studio/page.tsx`, `src/lib/domain/pace.ts`, `src/features/studio/overview/*` |
| P3.4 | Draft create + `PATCH` with version, shared Zod, `useAutosave`, conflict modal (45) | A, S | `src/app/api/studio/events/*`, `src/lib/schemas/studio-event.ts`, `src/features/studio/wizard/useAutosave.ts` |
| P3.5 | Wizard steps 1–4 (basics, story, venue incl. add-venue, schedule) + `Stepper` (60) | A, S | `src/features/studio/wizard/steps/*` |
| P3.6 | Tier endpoints + step 5 + live capacity meter ("Tiers total 350; venue capacity is 300.") (50) | A, S | `src/app/api/studio/events/[id]/tickets/*`, `…/steps/Tickets.tsx` |
| P3.7 | Steps 6–7 (lineup, review + checklist + publish), `lib/domain/publish-checklist.ts` + Zod⇄SQL parity (45) | A, S | `…/steps/{Lineup,Review}.tsx`, `src/lib/domain/publish-checklist.ts` |
| P3.8 | Event manager tabs, Attendees tab (`studio_attendees`, search, 5 s polling) (40) | A, P | `src/app/(studio)/studio/events/[id]/*`, `src/features/studio/attendees/*` |
| P3.9 | `GET …/attendees.csv` + CSV helper + audit + X7 (30) | A, P | `src/lib/domain/csv.ts`, `src/app/api/studio/events/[id]/attendees/*` |
| P3.10 | Image upload (signed URL) (25) | A, P — **first cut candidate** | `src/app/api/studio/events/[id]/image/route.ts` |
| P3.11 | Tests T13 (+parity), X11, X14; walk Scenario 2 steps 1–8 with Maya in a second browser (40) | V, S | `tests/{unit,integration}/*` |

**Database:** 0013. **API:** #26–#35. **Frontend:** W2 components + wizard. **Acceptance (BP L931):** Scenario 2 steps 1–8 pass; T13 passes.
**Order:** P3.1 → P3.4 → P3.5 → P3.6 → P3.7 → P3.11 (publish→purchase proof) ; P3.2/P3.3/P3.8/P3.9 in parallel streams; P3.10 last.
**Risks:** wizard state/autosave edge cases; Zod vs SQL parity drift; Recharts SSR hydration; role-gated UI leaks.
**Cut rule (BP L953, checkpoint H22/H24):** reduce wizard to **4 steps** (Basics+Story, Schedule, Tickets, Review & publish), manual **Save draft** instead of autosave, **drop CSV export** (list stays). Image upload is dropped before any of that.

---

#### P4 — Tessera Door (H22–H25; budget 3 h; task sum 4.0 h)

**Objective.** Staff can scan or paste tokens and get five unambiguous results, lookup by name/code, manual entry with reason, occupancy.
**Features.** F6. **Depends on:** P1 (tickets, tokens, staff), P2 (token endpoint and wallet), P1 seed.

| ID | Task (min) | Type | Files / modules |
|---|---|---|---|
| P4.1 | Migration 0012: `check_in`, `record_invalid_scan`, `door_lookup`, `door_occupancy` + **T7** (a–d) (55) | A+V, S | `*_fn_door.sql`, `tests/integration/door.test.ts` |
| P4.2 | `POST /api/checkin`, `/checkin/manual`, `GET /api/door/:eventId/lookup`, `/occupancy` + T8 HTTP + X13 (40) | A, S | `src/app/api/checkin/*`, `src/app/api/door/[eventId]/*` |
| P4.3 | `(door)` layout, `DoorShell`, `ScanResult` (5 variants), `PasteTokenField`, `OccupancyBar`, haptic/audio (50) | A, S | `src/app/(door)/door/[eventId]/*`, `src/features/door/*` |
| P4.4 | `LookupPanel`, `ManualEntryDialog`, role-based button (35) | A, P | `src/features/door/{LookupPanel,ManualEntryDialog}.tsx` |
| P4.5 | `CameraScanner` (`html5-qrcode`, dynamic import), fallbacks (30) | A, P — **first cut candidate** | `src/features/door/CameraScanner.tsx` |
| P4.6 | `scripts/demo-tokens.ts`; walk Scenario 3 steps 1–8 (30) | A+V, S | `scripts/demo-tokens.ts` |

**Database:** 0012. **API:** #22–#25. **Acceptance (BP L932):** Scenario 3 steps 1–8; **T7** passes; the duplicate result always shows first scan time + gate.
**Cut rule (BP L954, H25):** if T7 is not green at H25 stop other Door work until it is; drop camera scanning (keep paste); drop the manual-entry screen but keep name lookup.
**Risks:** camera/permissions/HTTPS-only (`getUserMedia` needs a secure context — the deployed Vercel URL is HTTPS; `localhost` also works); token timing in the demo (60 s — generate at the moment of use); concurrency in `check_in`.

---

#### P5 — Crew Plans (H25–H30; budget 5 h; task sum 6.1 h)

**Objective.** Optional group purchase, reliable across two browsers: shared hold, one order and payment per seat, partial completion, expiry, protection.
**Features.** F7. **Depends on:** P1 SQL base, P2 checkout and order page, P3 not required (can swap order with P4 if needed).

| ID | Task (min) | Type | Files / modules |
|---|---|---|---|
| P5.1 | Migration 0011 (§18.7): `create_crew_plan`, `claim_seat`, `create_seat_order`, `extend_crew_plan`, `cancel_crew_plan`, `leave_seat`, `remove_seat`, `_refresh_plan_status`, `get_plan_view` (75) | A+V, S | `*_fn_crew.sql` |
| P5.2 | Tests **CP-01…CP-14** (T5, T6) + **X1** lock-order stress (80) | A+V, S | `tests/integration/{crew,lock-order}.test.ts` |
| P5.3 | API routes #12–#18 (40) | A, P | `src/app/api/plans/*` |
| P5.4 | `/plans/[id]` page: `CrewPlanCard`, `SeatRow`, `InviteLink`, 3 s polling, live announcements, `HoldTimer` (60) | A, P | `src/app/(public)/plans/[id]/*`, `src/features/crew/*` |
| P5.5 | `CrewPlanDialog` on the event page; seat checkout variant `?plan&seat` (40) | A, P | `src/features/event/CrewPlanDialog.tsx`, checkout page |
| P5.6 | Claim-after-login flow; extend/cancel UI + `ConfirmDialog` (30) | A, P | `src/features/crew/*` |
| P5.7 | **CP-16**: two-context Playwright run with `DEMO_HOLD_SECONDS=10` (40) | V, S | `tests/e2e/crew.spec.ts` |

**Database:** 0011. **API:** §21.6. **Acceptance (BP L933):** **T5, T6** pass; Scenario 1 steps 4–7 work across two browsers; both timers agree within ±2 s; GA availability 60 → 57 → 58.
**Cut rule (BP L955, H30):** simplify to **host + up to 3 invited seats, no retry button, no extension, no remove/leave**, but keep expiry, release, no-oversell, partial completion. **If T5 still fails at H34: remove Crew Plans from the demo and say so**; Scenario 1 then uses the single-buyer path (BP L955).
**Risks:** deferrable-FK errors in the circular insert; lock order (X1); polling/clock offset in UI; interplay with `begin_payment`.

---

#### P6 — Ask Tessera (H30–H32; budget 2 h; task sum 2.8 h)

**Objective.** Sentence → validated filters → SQL → ranked, explained results; safe fallback.
**Features.** F8. **Depends on:** F1 components, seed (tags, last-7-day), `search_events`.

| ID | Task (min) | Type | Files / modules |
|---|---|---|---|
| P6.1 | `lib/ask/{schema,vocab,dates,rules,resolve}.ts` + ASK-U1…U4 (50) | A, S | `src/lib/ask/*`, `tests/unit/ask-*.test.ts` |
| P6.2 | `lib/ask/{search,rank,reasons,index}.ts`, `POST /api/ask`, ASK-I1…I3 against the seed (40) | A, S | `src/lib/ask/*`, `src/app/api/ask/route.ts` |
| P6.3 | `/ask` page, `AskBar`, chips, empty-state widening, home integration (40) | A, P | `src/app/(public)/ask/*`, `src/features/ask/*` |
| P6.4 | **M:** Anthropic key; `lib/ask/model.ts` + prompt; `npm run ask:live` over the five queries + injection samples; measure p50/p95 (40) | A+M+V, S | `src/lib/ask/{model,prompt}.ts`, `scripts/ask-live.ts` |

**Acceptance (BP L934):** T14 passes for the five queries **in both modes**; rules chip visible when applicable.
**Cut rule (BP L956, H32):** if the model route does not return valid filters, ship **rules-only** mode with the "Rules mode" chip. Rules mode alone must pass T14.
**Risks:** structured-output parameter compatibility (§33.3 VERIFY), latency > 3 s (R-26), date edge cases (R-34).

---

#### P7 — Polish and proof (H32–H36; budget 4 h; task sum 5.9 h)

**Objective.** Three scenarios pass twice from a clean reset; responsive and accessible; honest chips; demo reset reliable.
**Features.** All. **Depends on:** everything.

| ID | Task (min) | Type | Files / modules |
|---|---|---|---|
| P7.1 | Responsive pass at 390/768/1280 across all pages (60) | A+V, P | components/pages |
| P7.2 | Empty/loading/error states audit, motion on selection and QR, disclosure chips (mock/rules/short hold/door open), demo banner, "Demo status" in footer (50) | A, P | `src/components/shared/*` |
| P7.3 | **Seed final:** check-ins for completed events, refunds, assertions A1–A16, `demo-queries.generated.json`, `reset.ts`, SEED-2…6 (60) | A+V, S | `scripts/seed/{checkins,assertions,demo-queries,reset}.ts` |
| P7.4 | Playwright **T16** three scenarios + `npm run proof` script (75) | A+V, S | `tests/e2e/scenario-*.spec.ts`, `package.json` |
| P7.5 | T17 forms/keyboard, T18 axe + snapshots (40) | A, P | `tests/e2e/{forms,a11y,responsive}.spec.ts` |
| P7.6 | Lighthouse (mobile) on `/` and an event page, bundle-secrets scan (X8), headers/CSP check, deployment env audit (30) | V, P | `next.config.ts`, `scripts/check-bundle.ts` |
| P7.7 | Manual Stripe test-mode checklist, human review of screenshots, rehearsal of all scenarios **twice** from `seed:reset` (40) | V, S | `docs/demo-script.md` |

**Acceptance (BP L935):** **three scenarios pass twice from a clean reset**; Lighthouse mobile performance ≥ 85 on `/` and an event page; T15, T17, T18, X5, X6, X15, X16 pass.
**Cut rule (BP L957, H36):** if a scenario fails twice from a clean reset, **cut motion and polish first; never cut T1–T9**.
**Risks:** flaky e2e (use deterministic clocks, `retries:0` for the proof), seed duration, Lighthouse regressions from fonts/images.

---

#### Buffer — (H36–H38, 2 h)

Used **first** for failures in the proof (re-runs, flaky fixes). Only when `npm run proof` has passed twice may Should items start, **in BP order: S3 duplication, S2 organizer page, S1 promo codes, S4 referral tracking, S6 analytics, S8 map, S5 cancellation** (S7 excluded, R-01). Each ships behind its feature flag with its own tests **and** the three scenarios still green (BP L936). Details in Part VIII §61.

### 54.12 Wall-clock mapping (illustrative; adjust to your actual start)

| Working hour | Gate / checkpoint | Notes |
|---|---|---|
| H0 | Start | |
| H2 | P0 gate: deployed styled page | |
| H8 | **P1 gate (T1–T4, T8u, T9, T12)** + velocity check (§54.2) | **take the first sleep after this tag** |
| H14 | mock checkout end to end | BP H14 checkpoint |
| H16 | P2 gate | |
| H22 | event created in wizard is publishable and purchasable | BP H22 checkpoint |
| H25 | T7 green (duplicate scan) | |
| H30 | T5 and T6 green | |
| H32 | Ask model route valid (or rules-only) | |
| H36 | `npm run proof` green twice | |
| H38 | end | buffer used for proof failures |

---

## 55. Critical path

Chain of strictly dependent work (any slip here moves the end date):

`P0.2→P0.3→P0.7` (scaffold, env, base migrations) → `P1.1…P1.4` (schema) → `P1.6` (reserve + T1) → `P1.7` (orders + T4) → `P1.8` (payment events + T2/T3) → `P1.12→P1.13` (RLS + T9) → **P1 gate** → `P2.5→P2.6→P2.7→P2.8` (event page → holds → payment layer → checkout/order page) → *(needed by)* **P3.11** (publish → purchase proof) and **P5** (seat checkout) and **P7.4** (e2e) → `P5.1→P5.2` (crew SQL + tests) → `P5.4→P5.7` → `P7.3→P7.4→P7.7` (seed final → proof → rehearsal twice).

| Dependency | Why |
|---|---|
| P1 gate before any user-facing purchase UI | the UI is a client of functions whose behaviour T1–T4 define |
| P2.7 (payment layer) before P5 | seat orders use the same `create_order`/provider tail |
| P2.10 (token endpoint) before P4.6 | Door demo needs real tokens |
| P3 publish → P2 purchase | Scenario 2 step 6 requires the event to be purchasable |
| P1.17 + P2.11 + P7.3 (seed) before every e2e | scenarios depend on seeded state |
| P6 needs seed tags + `search_events` | ranking inputs |
| `p1-gate` tag before unattended agent work | protects the core |

**Off-critical-path (can slip without moving the end):** image upload, camera scanner, CSV (until P3 gate), remove/leave seat, Home rails beyond 2, offline metadata cache, CI setup, FEW-LEFT badge, parallax, Should items.

## 56. Parallelization opportunities

### 56.1 Streams (for one human + several agent sessions)

| Stream | Typical content | Constraint |
|---|---|---|
| **A — Database** | migrations + SQL tests in P1/P3/P4/P5 | strictly ordered inside P1 (§54.3); one agent at a time per migration; **human line-by-line review** for 0007–0009, 0011, 0012, 0015 |
| **B — UI shell & design** | tokens, shells, cards, filters, Studio layout, Door shell | needs only DTO shapes (§21) — can start with fixtures before APIs exist |
| **C — Pure libraries** | `lib/domain/*`, `lib/tokens`, `lib/ask/{dates,rules}`, CSV, pace, checklist, state-machine tables | no database; unit-test driven; ideal for agents |
| **D — Seed** | `scripts/seed/*` | needs migrations 0003–0006 + functions; long-running; run unattended |
| **E — Manual** | accounts, Stripe keys/webhook, Anthropic key, Vercel env | do during agent runs; **never block** A–D |

### 56.2 Concrete parallel pairs

P0: {P0.1 ∥ P0.2}, {P0.4 ∥ P0.5 ∥ P0.7} · P1: {P1.5 ∥ P1.6} after P1.1; {P1.14 ∥ P1.15 ∥ P1.16} from H3; {P1.9 ∥ P1.10 ∥ P1.11} after P1.8 · P2: {P2.2 ∥ P2.3 ∥ P2.4} and {P2.11 seed v2} from the start; {P2.9 manual Stripe setup ∥ P2.10} · P3: {P3.2 ∥ P3.3 ∥ P3.8 ∥ P3.9} · P4: {P4.4 ∥ P4.5} · P5: {P5.3 ∥ P5.4 ∥ P5.5} after P5.1 · P6: {P6.3 ∥ P6.4 (key)} · P7: {P7.1 ∥ P7.2 ∥ P7.5 ∥ P7.6}.

### 56.3 Delegating to an AI coding agent safely

**Prompt template (copy per task):** "Implement **<task id>** exactly as specified in `docs/plan/<file>.md` section <§>. Files to touch: <list>. Do not change anything else. Acceptance: run `<test command>`; all listed tests must pass. Do not weaken or delete tests. Follow `AGENTS.md` rules. Report: files changed, tests run, anything ambiguous."
**`AGENTS.md` (repo root, written in P0):** SQL conventions (§17.1), "never edit applied migrations — add a new one", "never import `lib/supabase/admin`/`lib/tokens/sign`/`lib/payments/stripe`/`lib/ask/model` into client code", "no bare `now()`", "no emoji", "all money in integer cents", "state transitions only through SQL functions", "tests must not be skipped", "ask before adding dependencies".
**Delegable with light review:** UI components, pages against fixtures, pure libs, Zod schemas, route-handler boilerplate, Playwright specs, seed `world.ts`, CSV, docs.
**Delegable but human-reviewed line by line:** migrations 0007–0010, 0011, 0012, 0015; `apply_payment_event`; RLS policies; token verification; anything touching money, stock, entry, or permissions.
**Unattended runs** (while you eat/sleep): only tasks whose **definition of done is an automated test** and whose edits are confined to new files. **Guard:** after `p1-gate`, a pre-commit/CI check fails if `supabase/migrations/*` files from P1 are modified (new migrations allowed) and if any test file under `tests/integration/{inventory,orders,orders-webhooks,late-payment,rls,security-grants}.test.ts` is edited without the commit message containing `[core-change]`. Review the overnight diff before merging.
**Needs your manual hands:** account creation, API keys, Stripe webhook setup, Vercel env vars, DNS/secrets, final taste review of screenshots, rehearsals.
**Verify manually (V):** every SQL function once in `psql`/Studio against the test expectations; one real Stripe test purchase; one real Anthropic run; camera scan on a phone over HTTPS; two-browser Crew Plan; Lighthouse; screen-reader smoke.

## 57. Cut criteria

### 57.1 Blueprint checkpoints (preserved; BP L949–957)

| Checkpoint | Criterion | If missed |
|---|---|---|
| H8–H10 | T1–T4 and T9 pass | **Stop all feature work until they pass**; shift every later phase by the delay; **the delay is taken from Crew Plans and Ask Tessera first** |
| H14 | Checkout completes end to end with the **mock** provider | If Stripe test mode is not working, **ship mock-only and show the mock chip; never claim real payments** |
| H22 | An event created in the wizard is publishable **and purchasable** | If not by H24: reduce the wizard to **4 steps** (basics, schedule, tiers, publish), manual save instead of autosave, **drop CSV export** |
| H25 | Duplicate detection (**T7**) passes | **Drop camera scanning**, keep paste; drop manual-entry screen, keep name lookup |
| H30 | **T5 and T6** pass | Simplify to **host + up to 3 invited seats, no retry button, no extension**; keep expiry, release, no-oversell. If **T5 still fails at H34: remove Crew Plans from the demo and say so** (Scenario 1 uses the single-buyer path) |
| H32 | Ask model route returns valid filters | Otherwise **rules-only mode + chip** |
| H36 | A scenario fails twice from a clean reset | **Cut motion and polish first; never cut T1–T9** |

**Never cut:** holds and inventory tests, late-payment handling, duplicate detection, the visual quality of the event page, the wallet, the Studio overview. **Nothing simulated is shown as complete** (mock payments, rules-only Ask, shortened demo holds, disabled door window each show a chip; offline Door, transfers, Copilot, admin console are not demonstrated at all).

### 57.2 Cut ladder (this plan; apply in order when the clock demands, earliest first)

| Rung | Cut | Saves (my estimate) | Side effects to disclose |
|---|---|---|---|
| 1 | Event image upload (use procedural cover) | 0.4 h | none |
| 2 | Camera scanning (paste only) | 0.5 h | Door demo uses pasted tokens |
| 3 | CSV export | 0.5 h | list remains |
| 4 | Remove/leave seat, extension, retry button (Crew fallback shape) | 0.8 h | plan page simpler |
| 5 | Home rails → 2; drop FEW-LEFT, parallax, count tweens | 0.5 h | calmer UI |
| 6 | Stripe → mock-only (chip) | 1.0 h | no real card path shown |
| 7 | Autosave → manual "Save draft"; wizard 7 → 4 steps | 1.5 h | longer authoring |
| 8 | Ask model → rules-only (chip) | 0.7 h | no live model demo |
| 9 | Crew Plans removed from the demo (declared) | 4.0 h | Scenario 1 single-buyer only |
| 10 | Motion/polish/responsive refinements | 1.5 h | plain visuals |

**Rules that never change:** (a) rungs 1–10 never touch P1 SQL, RLS, T1–T9 or `invariant_violations()`; (b) a cut is announced in `docs/progress.md` and the README "Known limits"; (c) a cut item is hidden or flagged, never left half-working (BP principle 8); (d) **no Should-have work while any Must acceptance test is red** (BP L922).

Next: **`08b-deploy-demo.md`** — sections 58 (deployment, security, reliability), 59 (demo scripts), 60 (final readiness checklist).
