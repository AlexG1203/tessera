# Progress log (real measurements; used for the H8 velocity check)

Format: `YYYY-MM-DD HH:MM | task | note`. Times are local (Europe/Bucharest).

## Environment facts (checked, not assumed)
- Node 20.12.2, npm 10.8.1, git 2.47.0. Docker CLI present, **engine not running** at P0.
- Next.js **16.4.6** (uses `proxy.ts`, not `middleware.ts`; async `cookies()`), React 19.3, Tailwind **4.3.3** (CSS-first `@theme`).
- `create-next-app` generated `AGENTS.md` telling agents to read `node_modules/next/dist/docs/` before coding. Followed.
- **Vitest pinned to 3.2.7**: Vitest 5 / Vite 8 require Node >= 20.19 or 22; this machine has 20.12.2. Forcing the install was rejected.
- `npm audit` reports 3 issues (1 moderate, 2 critical) **all inside Vitest 3's own dependencies** (`@vitest/mocker`, `tinypool`); the only fix is Vitest 5 (needs Node 22). They affect the local test runner only, not the deployed app or any user data. Accepted; revisit if Node is upgraded.

## P0 — Setup
- 2026-11-29 | scaffold Next.js app, deps, tsconfig strict (+noUncheckedIndexedAccess), prettier, vitest | done
- 2026-11-29 | `.env.example` + `src/lib/config/env.ts` (Zod, production guard rails) | 11 tests; a mutation check proved the MOCK_DELAY_MS=0 test catches the bug it was written for
- 2026-11-29 | design tokens (Tailwind v4 `@theme`), fonts (Fraunces/Geist/Geist Mono), Logo, Money, Button, DemoChip, token page | all 8 colours + pill radius verified in the production CSS bundle
- 2026-11-29 | `pricing.ts` + tests | the 19 distinct all-in prices of the blueprint catalog are reproduced exactly from whole-euro face prices
- 2026-11-29 | Supabase clients (browser/server/admin), `proxy.ts` session refresh + protected-area redirect, `safeNext` | 37 unit tests pass
- 2026-11-29 | ESLint `no-restricted-imports` for server-only modules | proven: a deliberate bad import fails lint
- Mutation-check finding: the explicit backslash rule in `safeNext` is redundant (the WHATWG URL parser already turns `/\x` into `//x`). Kept as cheap defence in depth; tests assert the outcome, not which line catches it.

## Not yet done in P0 (needs the owner)
- Supabase project + Vercel project + deployment (owner creates accounts; secrets go in `.env.local`/Vercel, never in chat).
- Docker Desktop must be running before P1 (real Postgres for T1/T2/T3/T7/T9).

## P1 — Transactional core (in progress)
- 2026-11-29 | Docker Desktop started; `supabase start` needed two attempts (first background run died with its shell; images cached on retry). Local stack: API 54321, DB 54322.
- 2026-11-29 | migrations 0001 (helpers), 0002 (identity), 0003 (catalog) applied from zero on real Postgres.
- 2026-11-29 | `tests/integration/schema.test.ts` (15) + `security-grants.test.ts` (4) = 19 tests pass. fee_cents SQL == TS for all 100,001 prices 0..100000.
- **Finding C-1** (see docs/plan/00-final-decisions.md §6): function privileges. Fixed with `lock_function_privileges()`; mutation-verified.
- 2026-11-29 | migrations 0004-0006 (inventory/crew, commerce, tickets/entry/audit): 37 constraint tests, every rule verified by violating it. Test bug found+fixed: a row-level trigger never fires on a DELETE that matches zero rows.
- 2026-11-29 | migration 0007: reserve_inventory / release_hold / expire_hold(s) / get_availability. **T1 PASSES** (50 concurrent on 10 seats -> exactly 10). Mutation check: removing the tier row lock makes T1 fail 3/3 runs, so the test really detects overselling.
- Bug found by tests: `app_error` raised "RAISE option cannot be null" whenever the optional detail was NULL. Fixed.
- 2026-11-29 | migrations 0008 (orders) + 0009 (payment events). **T4, T2, T3 PASS** (35 order/payment tests). Key rules proven: 20 concurrent identical keys -> 1 order; 20 concurrent webhook deliveries -> 1 effect; crash-rollback leaves no ledger row; failed payment keeps order pending (R-03); late success re-reserves or refunds and never steals stock reserved by someone else.
- Mutation checks: removing "release clock-expired item first" fails exactly test T3(c); ignoring the amount check fails the mismatch test. NOT mutation-verified: ledger `processed_at` rule (my edit was a no-op); the atomicity test covers it indirectly.
- Lint: `no-explicit-any` relaxed for tests/ and scripts/ only.
- 2026-11-29 | migration 0010 refunds: **T10 PASSES** (11 tests): backoff 1/5/30/60/60 min verified against the clock, needs_manual after the last attempt with the order still refund_required, SKIP LOCKED proven with 6 concurrent claimers, crashed-worker re-claim, pending-then-webhook flow.
- 2026-11-29 | migration 0010b state machines: **T12 PASSES** (17 tests). Every status pair of 7 machines (182 pairs) is tried on a real row; SQL table == TypeScript table (diffed). An older test that jumped a refund queued->succeeded was correctly rejected and fixed.
- Tooling lessons: JS String.replace treats `$$` as a literal `$` (ate a dollar-quote delimiter; fixed with a direct edit); ALTER TABLE refuses while deferred FK checks are pending (use `set constraints all immediate`).
- 2026-11-29 | Living Ticket token layer (keys, sign, verify, JWKS) + **T8 PASSES** (27 unit tests incl. alg:none, HS256-with-public-key confusion, attacker key with our kid, 300 random byte mutations, key rotation overlap).
- Mutation results for the verifier: clock tolerance, 60 s lifetime cap and audience check are each caught by a test. The explicit `alg === "EdDSA"` guard and the `algorithms` allow-list are NOT individually caught: probing showed `jose` itself refuses an HS256 token against an Ed25519 key, so there are three independent layers. Kept both guards as defence in depth; tests verify the outcome, not which layer stops it.
- 2026-11-29 | migration 0012 door: check_in / record_invalid_scan / door_lookup / door_occupancy. **T7 PASSES** (26 tests): duplicate returns the FIRST scan's time+gate+method; 20 concurrent scans -> exactly 1 'entered'; wrong_event recorded against the scanner's event and leaks no holder/tier/code; refunded beats stale version; manual entry needs lead + reason + audit; lookup is event-scoped, accent-insensitive, wildcard-safe; staff of event A forbidden on B for every function.
- Mutation finding (honest): removing the ticket row lock does NOT fail the concurrency test, because the partial unique index `check_ins_one_entry` + the unique_violation handler independently guarantee one entry. So "a ticket cannot be entered twice" is guaranteed by the DATABASE CONSTRAINT even without the lock; the lock is a redundant second layer. Same for removing the status check.
- 2026-11-29 | migrations 0013a (studio guards), 0015 (RLS + grants), 0014 (demo_reset + invariant_violations). **T9 PASSES** (29 tests as REAL API roles via `set role` + JWT claims): anon sees only public data and can write nothing; attendees see only their own tickets/orders/payments/holds; org B is invisible to org A; viewer is read-only in the database; manager cannot edit the organization profile; owner can edit description/logo only; forged JWT metadata grants nothing; no API role can touch audit_log/webhook_events/app_settings or TRUNCATE anything; crew roster view exposes no user ids/orders.
- **Bug found by T9 (would have broken Studio):** `lock_function_privileges()` re-revoked every function from the API roles at each migration, so trigger-called helpers (`app_now`, `_is_trusted_writer`) became un-executable and EVERY organizer edit failed. Fix: one central allowlist inside `lock_function_privileges()` (mirrored in the grants test).
- Finding: Supabase gives anon/authenticated ALL privileges on new tables (incl. TRUNCATE, which RLS does not cover). Migration 0015 revokes everything, then grants the minimum with column-level grants.
- Mutation results: viewer-write policy, orders-readable-by-all: caught. Self-publish: the first test was FALSE CONFIDENCE (an incomplete draft is rejected by the shape constraint, hiding the status guard). Added a complete-draft test; removing both status protections now fails it. Status is protected by TWO independent layers (column grant + trigger), so removing one alone is not detectable.
- `demo_reset()` + vitest globalSetup: every integration run now starts from an empty database. `invariant_violations()` verified to detect I-01, I-03, I-07, I-13, I-16 corruption AND to be empty after a realistic operation mix and a concurrent storm.
- 2026-11-29 | seed v1: calendar (DST-safe, shift 0 for 29 Nov to 5 Dec; tested), world.ts (16 events, 26 tiers, 22 performers, 5 orgs, 7 identities) with 74 tests against a LITERAL copy of the blueprint table (all-in prices, sold, quantities, 5,940 total, 2,270 Nocturne Collective, 89%/91%). `npm run seed:reset` builds it in 0.3 s.
- Findings (C-5, C-6, C-7 in docs/plan/00-final-decisions.md): proxy.ts silently ignored in the project root; supabase-js >= 2.106 needs Node 22; auth.users token columns must be '' not NULL. Each found only by running the real thing.
- 2026-11-29 | API foundation (errors, Origin/CSRF, JSON check, token-bucket limiter, handler wrapper), auth pages (/login, /register), server actions, httpOnly cookie hardening. 27 unit tests + **20 Playwright tests, 5 consecutive clean runs**.
- Found only in a real browser: axe `label-content-name-mismatch` (logo accessible name; fixed: a visually hidden word equal to the visible one, WCAG 2.5.3); Next 16 Cache Components build failure (C-8); httpOnly (C-9); my own login rate limit throttling the suite (C-10). A mutation check that did not apply (`mutated: false`) was caught and redone with the Edit tool.
- NOT done: pages for the home feed content, explore, event page (P2). /login and /register are the only real pages besides a token page.
- 2026-11-29 | Test-isolation defect: the integration suite wipes the database (demo_reset) and the e2e suite needs the demo world, so they broke each other depending on run order (11 e2e failures "Invalid login credentials" after test:int). I first blamed my refactor; wrong. Fix: Playwright globalSetup seeds its own world. Lesson: read the actual error before attributing a failure to the last change.
- Known warning (not fixed): under signed-in traffic the production server logs "During prerendering, fetch() rejects" and "unstable value Date.now()" from the Supabase auth client's session recovery. Anonymous traffic logs nothing and all output is correct. To revisit in P7 (log hygiene).
- Process lesson (twice): I committed with a failing lint and then with a broken test run. From now on: run typecheck + lint + all three test layers and read each result BEFORE `git commit`.
