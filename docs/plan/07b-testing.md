# TESSERA — IMPLEMENTATION PLAN
## PART VI-B — Testing, invariants and acceptance (sections 48–53)

> Priority key (BP L897): **P0** = acceptance gate for the phase that introduces it (never cut, BP L957) · **P1** = must pass before the final proof · **P2** = polish gate. "Blocks" = a failing test stops the phase from being declared done.
> Principle: tests concentrate on **money, inventory, tokens, access** and the **three demo scenarios**, not coverage percentage (BP L897).

---

## 48. Test infrastructure

> **Numbering note.** The brief's outline lists *48 unit · 49 integration · 50 e2e · 51 security tests*. This plan organises the same content as: **§48 infrastructure (all layers)**, **§49 T1–T18 specifications (layer stated per test)**, **§50 additional tests (X1–X16)**, **§51 security tests (index below)**, §52 invariants, §53 acceptance.

### 48.1 Tools (nothing extra)

| Concern | Tool | Notes |
|---|---|---|
| Unit | **Vitest** (`node` environment) | pure TS in `lib/domain`, `lib/tokens`, `lib/ask`, `lib/api` |
| Integration | **Vitest** + **`pg`** against **local Supabase Postgres** (`SUPABASE_DB_URL`) and `supabase-js` (PostgREST/Auth) where RLS matters | serial **files** (`--no-file-parallelism`), **parallelism inside tests** where concurrency is the point |
| E2E | **Playwright** (`chromium`; `webkit` smoke) | `webServer` starts `next start` against local Supabase with `PAYMENT_PROVIDER=mock`, `ASK_MODE=rules`, `MOCK_DELAY_MS=300`, `DEMO_HOLD_SECONDS=10`, `DEMO_DOOR_ALWAYS_OPEN=true` |
| A11y | `@axe-core/playwright` | `tests/e2e/a11y.spec.ts` |
| Contract/lint | Vitest tests that grep migrations and bundles | §20.7 |

### 48.2 Test database lifecycle

1. `npm run db:start` (local stack) → `npm run db:reset` (all migrations) — **once per test run** (global setup).
2. `tests/helpers/db.ts`:
   - `pool` (max 60 connections; T1 needs 50 concurrent clients).
   - `resetData()` — `select demo_reset()` + `delete from auth.users where email like 'test-%'` (fast, ~100 ms) before **each test file** (not each test) for integration; per test, tests create their own uniquely named fixtures (`org-<uuid>`) so they are independent.
   - **Factories** (`tests/helpers/factories.ts`): `makeUser()`, `makeOrg(withMembers)`, `makeVenue()`, `makeEvent({status, capacity})`, `makeTier({qty, price})`, `publish(event)`, `makeHold`, `payOrder(order)` (calls `apply_payment_event` with a `mock` event), `makePlan`. They call the **same SQL functions** as the app wherever a state machine is involved.
   - `runConcurrently(n, fn)` — opens `n` separate connections, awaits a **barrier** (`Promise.all` on a shared deferred), fires `fn(conn, i)` together, returns settled results.
   - **Clock:** `withNow(client, isoString, fn)` sets `app.now_override` (local to the transaction/session) so expiry, protection and backoff are tested **without sleeping**. A helper `advance(conn, seconds)` updates the override.
   - **Auth sessions:** `signIn(email)` via `supabase-js` anon client against local Auth to get a real JWT → used for RLS tests and `fetch` calls to route handlers (spawned `next start` or direct handler invocation through `createMocks`-free approach: route handlers are plain functions → call `POST(new Request(...))` with cookies set, avoiding an HTTP server for most integration tests).
3. **Stripe is never called in automated tests.** `PaymentProvider` stubs/mock only; Stripe signature verification is unit-tested with a locally generated `Stripe-Signature` (`stripe.webhooks.generateTestHeaderString`). A **manual** Stripe test-mode checklist (§60) covers the real PaymentIntent path once at H14–H16 and again at P7.
4. **Anthropic is never called in automated tests**; the stub client returns fixtures. `npm run ask:live` is a manual gate (R-26).
5. **CI (optional, recommended):** GitHub Actions job: Node 22 → `npx supabase start` → `npm run db:reset` → `npm run typecheck && npm run lint && npm run test` (unit + integration) → Playwright on `push` to `main` (P7). Time-boxed: skip CI setup if P0 overruns; the local `npm run test` is the real gate.

### 48.3 Directory map and naming

`tests/unit/*.test.ts`, `tests/integration/*.test.ts`, `tests/e2e/*.spec.ts` (as in §14). Test IDs appear in `describe` titles (`T1 — concurrent holds`) so the gate report can grep them. A script `npm run gate -- p1` runs the **exact test IDs** that block phase P1 (`vitest -t "T1|T2|…"`), printing PASS/FAIL per ID.

---

## 49. T1–T18 specifications (blueprint tests, implementation-ready)

Common fixture names: **tier-10** = published event + tier with `quantity_total = 10`; **tier-4** = 4 seats; users `u1…u60` created by factories; "pay(o)" = `apply_payment_event('mock', …, 'payment_succeeded', …)`.

### T1 — 50 concurrent holds on a 10-seat tier (P0, integration, **blocks P1**)
- **Purpose:** prove no oversell and serialisation under real concurrency (BP L901).
- **Pre:** tier-10 (1 per-order max high enough), 50 distinct users with sessions/ids.
- **Steps:** `runConcurrently(50, (c,i) => select reserve_inventory(u_i, tier, 1, 600))`.
- **Expected:** exactly **10** succeed; **40** fail with `sold_out`; `sum(items.quantity where active) = 10`; `get_availability.available = 0`; `quantity_sold = 0`; no `40P01`. Variants: (b) 25 users × qty 2 → exactly 5 succeed; (c) **mixed quantities** 50 users random qty 1–3 → `Σ held ≤ 10` and `held + remaining ≥ …`; (d) **HTTP level**: 50 parallel `POST /api/holds` → same counts, no 5xx; (e) loser receives `409 sold_out` with `details.available`.
- **Also asserts:** after releasing 3 holds, 3 new users succeed (availability exact).

### T2 — Duplicate and out-of-order webhooks (P0, integration, **blocks P1**)
- **Pre:** order `pending`, payment attempt 1, hold item active, `begin_payment` called.
- **Steps (each a separate scenario):** (a) `payment_succeeded` ×2 same `event_id` → 1 ticket set; second returns `duplicate`; (b) **different** `event_id`s, same PI (Stripe can send twice with new ids) → second is `noop` (payment already succeeded) → still 1 set; (c) `payment_failed` arrives **after** `payment_succeeded` → ignored (`noop`), order stays `paid`; (d) `payment_failed` then `payment_succeeded` (cancel-vs-confirm race) → `paid`, 1 set (provider-confirmed success wins, R-03); (e) `payment_processing` after success → ignored; (f) 20 concurrent deliveries of the same event → exactly 1 effect; (g) **crash atomicity**: begin a transaction, call `apply_payment_event`, `ROLLBACK` before commit (simulates a crash) → no `webhook_events` row, no order change; replay commits cleanly.
- **Expected:** `count(tickets)` = qty; `quantity_sold` += qty once; `webhook_events.processed_at` set; unique `(order_item_id, seq)` never violated.

### T3 — Payment after the hold item was released (P0, integration, **blocks P1**)
- **Cases:**
  - (a) *Stock available:* item released by expiry (advance clock past `expires_at`, run `expire_holds`), tier still has stock, success arrives → order `paid`, `note='late_confirmed'`, tickets issued, `quantity_sold` += qty, item `consumed`.
  - (b) *No stock:* after release another user buys the remaining seats; success arrives → order **`refund_required`** (`note='late_payment_no_stock'`), **no tickets**, one `refunds` row `queued` reason `late_payment_no_stock`, `quantity_sold` unchanged, audit row.
  - (c) *Clock-expired but not swept* (sweep never ran): success arrives → treated as released (step 5 of §18.5) → same outcomes as (a)/(b) based on stock; **never consumes a seat another user already holds** (variant: user B reserves the same last seat after A's expiry, then A's success → A gets `refund_required`).
  - (d) *Tier deactivated meanwhile* → refund path.
  - (e) *Crew seat released then paid* → seat `released → paid` only when `released_reason='expired'`; for `removed`, seat stays `removed` + refund/re-reserve.
- **Expected:** invariants I-01, I-03, I-05 hold; the buyer-facing `ui_state` is `refund_in_progress` / `late_confirmed` with the exact copy.

### T4 — Idempotent order creation (P0, integration, **blocks P1**)
- **Steps:** (a) `create_order` twice sequentially with the same key → same `order.id`, `payments` count 1, `replayed=true`; (b) **20 concurrent** calls same key → 1 order, 1 payment; (c) same key, **different hold item** → `idempotency_key_reused`; (d) two different keys for the same hold → second gets `order_exists_for_hold`; (e) same key by two different users → two independent orders (scoped per user); (f) HTTP: `POST /api/orders` without header → 400 `idempotency_key_required`; replay returns **200** with the same body; (g) provider failure between SQL and provider call then retry with the same key → one order, one `payments` row, provider ref set exactly once (Stripe idempotency key `pi:<payment_id>`).

### T5 — Crew Plan partial completion (P0, integration, **blocks P5**)
- **BP statement:** 3 seats, 2 paid, 1 unpaid at expiry → paid seats keep tickets, unpaid released, plan `partially_completed`, availability restored (BP L905). Detailed cases **CP-01…CP-16** in §32.6; **T5 = CP-06 + CP-07 + CP-14 + CP-01..05 prerequisites**.
- **Key assertions:** after expiry: seat statuses `[paid, paid, released]`; tickets 2 (owners correct); `plan.status='partially_completed'`; tier availability = initial − 2 (the unpaid seat restored); hold `partially_consumed → consumed`/`expired` per `_refresh_hold_status`; the sweep run twice changes nothing.

### T6 — In-flight protection and failed payment (P0, integration, **blocks P5**)
- **Cases:** CP-08 (protected seat survives expiry sweep, resolves to `paid`), CP-09 (failure → `payment_failed`, **order stays `pending`**, retry attempt on the same order, success), CP-10 (protection lapses → late rule), plus single-buyer equivalent: `begin_payment` then expiry → item not released; `begin_payment` **after** expiry → `hold_expired`; `release_hold` while processing → `payment_in_progress`; processing payment never gets its order marked `expired` by the sweep.

### T7 — Duplicate scan and concurrency (P0, integration, **blocks P4**)
- **Steps:** valid ticket; (a) scan twice sequentially → `entered` then `duplicate` with `first_scan = {at, gate, method}` from the first row; (b) **20 concurrent scans** from 5 connections/staff users → exactly one `entered` check-in row, 19 `duplicate` rows, ticket `used` once, occupancy = 1; (c) manual entry after a scan → `duplicate`; (d) two **different** tickets scanned concurrently → both `entered`.
- **Also:** `check_ins_one_entry` partial unique index rejects a hand-inserted second `entered` row (`23505`).

### T8 — Token tests (P0, unit + integration, **blocks P1 for unit, P4 for HTTP**)
- Specified in §25.7 (tampered payload/signature, `alg:none`/HS256 confusion, expired, `iat` future, unknown `kid`, wrong audience/issuer, lifetime > 60 s, rotation overlap) plus Door-level: wrong event → `wrong_event` with **no holder data**; after refund `ver` mismatch / status → `refunded`; token for another environment's key → `bad_signature`.
- **Property test:** 200 random single-byte mutations of a valid token never verify.

### T9 — RLS and authorization isolation (P0, integration, **blocks P1**)
- Executable matrix in §20.6 (26 rows). Additional: PostgREST exposure test (no definer function callable by users except whitelist); `select` from every table as anon returns no private rows; guard-trigger tests (self-publish via PATCH `status`, `quantity_sold` edit, `is_featured` edit, `organization_id` move); scanner-A-on-event-B 403; viewer write attempts via **both** handler (403) and direct PostgREST (0 rows/denied).
- **Pre:** users Maya, Luca, Dani, Sara, Mihai, Tudor, OrgB-owner, anon with real sessions.

### T10 — Refund failure and backoff (P1, integration, blocks final proof)
- **Steps:** create `refund_required` order + queued refund; provider stub fails retryably; with `app.now_override`: attempt 1 → `failed`, `next_attempt_at = +1 min`; claim before due → none; attempt 2 → +5 min; attempt 3 → +30 min; attempts 4–9 → +60 min; attempt 10 → `needs_manual=true`, audit `refund.manual_required`, `studio_refund_alerts` returns it; **order still `refund_required`** (never `refunded`); then a successful refund → order `refunded`, payment `refunded`, refund `succeeded`; stuck `processing` > 10 min is re-claimed; two concurrent `claim_refunds` calls never return the same refund (`SKIP LOCKED`); duplicate Stripe refund prevented by idempotency key (stub records keys).

### T11 — Fee, promo and totals (P1, unit)
- Table-driven: `feeCents` for 0…100,000 equals SQL `fee_cents` (batch compare); known values (2800→152; 4000→200; 1500→100; 12000→520; 26000→1080); `lineTotals`; rounding half-up edge (price 12.5 → 50 cents boundary: `feeCents(1250)=90`); total identity `total = subtotal + fee − discount`; discount cap (never negative total); **client-tampered total ignored** (API test posts `{total_cents: 1}` extra field → 400 unknown key / ignored by `.strict()`); if S1 built: percent/amount/limits/expiry reasons.

### T12 — Illegal state transitions (P1, unit + integration)
- For each machine (order, payment, ticket, seat, plan, hold item, refund) enumerate **all (from,to) pairs**: allowed pairs succeed via the owning function/trigger; every other pair raises `illegal_transition` in Postgres (direct `update … set status`) **and** `assertTransition` throws in TS; the table in `lib/domain/state-machines.ts` is **diffed against the SQL allow-list** (parsed from `pg_get_functiondef`) so they cannot drift.

### T13 — Publish checklist, dates, capacity (P1, unit + integration, **blocks P3**)
- One fixture per blocker code (§18.9) expects exactly that code; combined bad draft expects the union; **"350 on a 300 venue" rejected** with message "Tiers total 350; venue capacity is 300." and "300" accepted; sales end after start → `sales_end_after_start`; `starts_at` in the past → `starts_in_past`; Zod ⇄ SQL **parity test** over 200 PRNG-generated drafts; `version` conflict; viewer cannot publish (also T9); self-publish via PATCH impossible; locked fields after sales (price, venue, slug); idempotent re-publish.

### T14 — Ask Tessera (P1, unit + integration, **blocks P6**)
- ASK-U1…U5, ASK-I1…I3 (§33.11). **Blocking set:** the five queries return exactly the expected events/order in **rules** mode and in **stub-model** mode; malformed model outputs (not JSON, extra key, wrong type, unknown tag, refusal, timeout) are rejected and fall back; empty-state widening for `jazz in Constanta`; model output never reaches the UI except through validated filters; injection samples ignored. `ASK-L1` (live) is the H32 gate with latency stats.

### T15 — Seed assertions (P1, script, blocks final proof)
- `npm run seed:reset` from an empty DB ends with A1–A16 passing (§45.7), `SEED-2…6` pass.

### T16 — Three demo scenarios end to end (P1, Playwright, **blocks P7**)
- Full specification in §59 (scripts). Runs: S1 (attendee, incl. Crew Plan with 2 contexts and `DEMO_HOLD_SECONDS=10`, single-buyer variation), S2 (organizer incl. two contexts for Maya's purchase and a viewer check), S3 (door with pasted tokens from the test helper that signs with the test key). **Gate:** all three pass **twice consecutively from `seed:reset`** (BP L935) — a script `npm run proof` runs reset → S1 → S2 → S3 → reset → S1 → S2 → S3.
- Playwright config: `retries: 0` for proof runs (flakiness is a bug), `workers: 1`, traces on failure.

### T17 — Form validation and keyboard path (P2, Playwright)
- Field-error messages for register/login/checkout/wizard steps; wizard blocks forward on invalid step; keyboard-only: Tab/Enter through event selection → checkout (Stripe iframe excluded; mock form used) → order page; focus management on error summary; skip link.

### T18 — Responsive snapshots and a11y (P2, Playwright + axe)
- Pages: `/`, `/explore`, `/ask?q=…`, `/events/nocturne-warehouse-07`, `/login`, `/account/tickets` (seeded ticket), `/account/tickets/[id]`, `/plans/[id]` (fixture plan), `/studio`, `/studio/events/[id]`, `/door/[id]`. Viewports **390×844, 768×1024, 1280×800**. Assertions: no horizontal overflow (`scrollWidth ≤ clientWidth`); screenshots stored as **artifacts for human review** (no pixel-diff gate on the first run; baseline committed after human approval at P7); axe → **no serious/critical** violations (BP L1017).

---

## 50. Additional tests introduced by this plan (all small, all listed so none is forgotten)

| ID | Test | Layer | Pri | Blocks |
|---|---|---|---|---|
| X1 | **Lock-order stress** (§19.2): 20 workers × 10 s random operation mix on a 5-seat tier; zero `40P01`; invariants I-01…I-06 hold at end and at 20 sample points | integration | P0 | P5 |
| X2 | **Lazy ≡ sweep** equivalence: same scenario with and without running `expire_holds`, results identical at every read endpoint | integration | P0 | P1 |
| X3 | Webhook route: signature valid/invalid, malformed JSON, unknown event type ignored, 500 on `retry`, no payload logging | integration | P0 | P2 |
| X4 | Mock provider parity: T2/T3/T4 run once with `provider='mock'` and once through the Stripe-event normaliser fed with recorded fixture events | integration | P1 | P2 |
| X5 | Origin/CSRF: cross-origin POST → 403; same-origin OK; webhook & cron exempt but authenticated | integration | P1 | P2 |
| X6 | Rate limits: 13th `/token` in 60 s → 429 with `Retry-After`; `/api/ask` 11th → 429 | integration | P2 | — |
| X7 | CSV: escaper (formula injection, quotes, newlines, unicode), BOM, CRLF, audit row, viewer 403 | unit + integration | P1 | P3 |
| X8 | Bundle secrets scan (`check-bundle.ts`) and ESLint restricted-imports | script | P0 | P7 (and each deploy) |
| X9 | Migration lint: definer functions have `search_path`, revokes, no bare `now()` | script | P1 | P1 |
| X10 | Availability DTO equals `total − sold − effective held` across random states | property | P1 | P2 |
| X11 | Pace function parity TS ⇄ SQL; fixed-instant seed expectation | unit + integration | P1 | P3 |
| X12 | Order `ui_state` mapping covers every (order, payment, hold) combination | unit | P1 | P2 |
| X13 | Door entry-window rule (R-31) with flag on/off; `DEMO_DOOR_ALWAYS_OPEN` chip | integration | P1 | P4 |
| X14 | Tier deactivation releases un-protected holds and keeps protected ones; sold tickets untouched | integration | P1 | P3 |
| X15 | Contrast tokens (R-27) | unit | P2 | P7 |
| X16 | Emoji lint on UI copy | script | P2 | P7 |

---

## 51. Security tests (index; every item is defined elsewhere, listed here so none is forgotten)

| Area | Tests | Where defined |
|---|---|---|
| Row-level security and privilege escalation | T9 (26-row matrix), `security-grants.test.ts` (definer functions not callable by users), guard-trigger bypass attempts | §20.6, §20.7 |
| Authentication and redirects | AUTH-1…AUTH-9 (incl. open-redirect, session expiry, forged metadata role, Origin/CSRF) | §34.4, X5 |
| Payments | webhook signature, idempotency, amount-mismatch, atomicity (T2, X3), client-tampered totals (T11), mock disabled in production (SEED-3/4, env guard unit test) | §21.5, §23 |
| Credentials | T8 (tampering, `alg` confusion, expiry, wrong event/audience/`ver`, rotation) | §25.7 |
| Door | scanner scope, wrong event no data leak, minimal lookup fields, manual-entry role and reason | §21.8, T7, T9 #19 |
| Secrets exposure | X8 bundle scan, ESLint restricted imports, `server-only` | §13.3, §58.9 |
| Input handling | Zod `.strict()` on every handler, CSV formula injection (X7), `safeNext`, Ask prompt-injection samples | §21.1, §33.11 |
| Rate limits and abuse | X6 | §21.1 |
| Scope | `scope-guard.test.ts` (no transfer/admin/offline artefacts) | §64 |

## 52. Critical invariants (always true; each enforced by DB + tested)

| ID | Invariant | Enforced by | Verified by |
|---|---|---|---|
| **I-01** | **Inventory cannot be oversold:** for every tier, `quantity_sold + Σ effective-held ≤ quantity_total`; and `quantity_sold ≤ quantity_total` | `reserve_inventory` under tier lock; `CHECK (quantity_sold between 0 and quantity_total)`; late re-reserve rechecks; effective-hold rule | T1, T3, X1, X2, A2 (seed), runtime SQL probe `select * from invariant_violations()` (a diagnostic function returning offending rows; run by tests after every scenario and by `seed:assert`) |
| **I-02** | **Duplicate webhooks cannot issue duplicate tickets** | `webhook_events` PK + `processed_at`; payment-status guard; `unique(order_item_id, seq)` | T2 |
| **I-03** | **Tickets exist only for confirmed payment:** every ticket's order is `paid`/`refunded`/`partially_refunded`/`cancelled` with a `succeeded|refunded` payment; tickets are inserted only inside `_issue_tickets` called from `_on_payment_succeeded` | no INSERT grants; function-only | T2, T3, A16, `invariant_violations()` |
| **I-04** | **A failed payment never silently becomes a paid order:** order → `paid` only via provider-confirmed `payment_succeeded` with matching amount | `_on_payment_succeeded` decision table (amount check, step 2) | T2(c,d), T6 |
| **I-05** | **A late payment never consumes stock that is not available:** consumption requires an effective item or a successful re-reserve under the tier lock | §18.5 steps 5–7 | T3 |
| **I-06** | **Paid Crew Plan seats are never released by expiry or cancellation** | `_release_item` only touches `active` items; paid items are `consumed` | T5, CP-11 |
| **I-07** | **A ticket cannot be entered twice** | `check_ins_one_entry` partial unique index + row lock in `check_in` | T7 |
| **I-08** | **A refunded/cancelled ticket is never accepted at the door** | live `status` + `credential_version` check in `check_in` | T7/T8 door variants |
| **I-09** | **A scanner cannot access another event:** staff re-check in SQL; `wrong_event` result; lookup scoped | `event_staff` re-check in every door function | T7, T9 #19 |
| **I-10** | **A viewer cannot modify organizer data** | RLS policies + column grants + guard triggers + `publish_event` role check + handler checks | T9 #4–5 |
| **I-11** | **Client-provided prices, totals, roles and ids are never trusted:** amounts recomputed from DB, roles from membership rows | `_create_order_for_item`, `.strict()` Zod, §15.2 | T11, T9 #23 |
| **I-12** | **A user cannot read another user's tickets/orders/holds** | RLS + definer functions with explicit `p_user` | T9 #14–16, #26 |
| **I-13** | **Orders always satisfy `total = subtotal + fee − discount` and `total > 0`** | CHECK constraints | A4 |
| **I-14** | **A Crew plan's `expires_at` equals its hold's `expires_at` while open** | `create/extend` update both; sweep reads either | CP-12, probe |
| **I-15** | **Every state change follows its machine** | `enforce_*_transition` triggers | T12 |
| **I-16** | **Sold counts change only inside `_on_payment_succeeded`'s consume/re-reserve (and, in S5, cancellation); refunds never restock (R-11)** | no UPDATE grant on `ticket_types.quantity_sold`; only definer functions write it | A1, T10, probe |
| **I-17** | **Audit log is append-only** | trigger + privileges | T9 #21 |
| **I-18** | **Secrets never reach the client** | `server-only`, ESLint, bundle scan | X8 |
| **I-19** | **Webhook processing is atomic with its idempotency record** | single SQL function/transaction | T2(g) |
| **I-20** | **A ticket's `owner_id` equals its order's buyer** (no transfers) | `_issue_tickets` only; no UPDATE grant | `invariant_violations()` |

`invariant_violations()` (migration 0014 helper, service-only) returns one row per violation for I-01, I-03, I-13, I-14, I-16, I-20 and the hold/plan consistency rules; integration tests call it in `afterEach`, and the lock-order stress test calls it every 500 ms.

---

## 53. Acceptance criteria (phase gates; mirrors BP L926–936 with test IDs)

| Phase | Gate (all must pass) |
|---|---|
| **P0 Setup** | A styled page deployed on Vercel; Supabase connected; `npm run check:env` OK; **no secret in `NEXT_PUBLIC_*`**; `X8` bundle scan passes; fonts and tokens render |
| **P1 Transactional core** | **T1, T2, T3, T4, T8 (unit), T9, T12** + X2, X9, `invariant_violations()` clean; seed v1 loads; login works for seven identities; migrations 0001–0015 apply from zero |
| **P2 Attendee flow** | Scenario 1 **steps 1, 3, 6 and 8** and the **single-buyer variation** work with the **mock provider**; X3, X4, X10, X12 pass; Stripe test path verified manually once |
| **P3 Studio** | Scenario 2 **steps 1–8** work; **T13**, X7, X11, X14 pass |
| **P4 Door** | Scenario 3 **steps 1–8** work (pasted tokens); **T7**, T8 (HTTP), X13 pass |
| **P5 Crew Plans** | **T5, T6**, CP-01…CP-15, X1; Scenario 1 **steps 4–7** work across two contexts |
| **P6 Ask** | **T14** (five queries, both modes); live latency measured; chips visible |
| **P7 Proof** | `npm run proof` passes **twice consecutively** (T16); Lighthouse mobile performance ≥ 85 on `/` and an event page; T15; T17, T18 (axe clean); X5, X6, X15, X16; manual checklist §60 |
| **Buffer** | each Should item ships only with its own tests green **and** `npm run proof` still green |

Next: **PART VII — Delivery and Demonstration** — `08a-schedule.md` (sections 54–57) and `08b-deploy-demo.md` (sections 58–60).
