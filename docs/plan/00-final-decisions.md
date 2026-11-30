# TESSERA — FINAL DECISIONS (supersedes any "default" or "approval needed" wording in files 01–10)

> Made on 2026-11-29 by the implementer (Claude), at the owner's instruction: "you need to decide because you will implement it". Where a plan file says "needs approval" or gives a default, **this file wins**. The owner may reverse any item; each entry says what reversing costs.

## 1. Product and scope decisions

| ID | Decision (FINAL) | Why | Cost of reversing later |
|---|---|---|---|
| R-01 | **Ticket transfer (S7) is excluded.** No table, route, button or copy. Scope-guard test enforces it | The blueprint never gave it a table, endpoint or state rules, so it cannot be built correctly from the document | ~2 h plus a rewrite of invariant I-20 (design sketch in §61.8) |
| R-05 | `DEMO_HOLD_SECONDS` shortens **Crew Plan holds only**. Single-buyer checkout stays at 10 min. **Default demo value: 120 s** (the blueprint says "for example 90") | Scenario 1 steps 4–7 need two logins and two payments inside one hold; 90 s is too tight for a first run. Change it by env var, no code change | none (env var) |
| R-06 | Footer reads "Tessera — a prototype by EPS". Never "built on / runs on the EPS engine". README states "standalone prototype, no EPS integration" | No EPS code or API is used, so the claim would be false | copy only |
| R-09 | **Per-minute jobs run through Supabase `pg_cron` plus expiry-on-read.** Vercel Cron only for the daily `reconcile` and `retry-refunds`. No dependency on a Vercel paid plan | Works on any plan, and correctness never depends on a scheduler | none |
| R-11 | **Refunds do not restock** (`quantity_sold` keeps refunded tickets) | Only this reading makes the blueprint's own 89 % / 91 % check-in figures true | would change seed numbers A1/A10 |
| R-16 | Navigation shows only what is built. Map, organizer-page link, Promo, Analytics, Orders and Team are hidden behind `FEATURE_*` flags (default off) | "Say what is simulated" (BP principle 8) | flip a flag |
| R-26 | Ask model = **`claude-opus-5-5`**, effort `low`, 3 s timeout, no retries. **If the measured p95 is over 2.5 s or the fallback rate over 20 %, I switch to `claude-haiku-5-5` without asking** and record the measurement in `docs/progress.md`. The rules fallback always exists | Quality first, with a hard latency backstop; both models support the same structured-output call | env var `ANTHROPIC_MODEL` |
| OQ-A | **CSV export is owner/manager only.** Viewers can list attendees but not export | An export is bulk personal data and is audited; the blueprint calls viewers "read-only" | one boolean |
| R-34 | "This weekend" = Fri–Sun of the ISO week containing *today + 1 day* | Makes the Ask demo correct from Sun 29 Nov through Sat 5 Dec | none |

## 2. Environment decisions (checked on this machine today)

| Item | Finding | Decision |
|---|---|---|
| Node.js | **v20.12.2** (plan assumed 22 LTS) | **Keep Node 20.12.2.** Next.js needs ≥ 20.9. Pin `"engines": {"node": ">=20.9"}`. If any dependency refuses it, install Node 22 LTS then |
| npm | 10.8.1 | use npm |
| Git | 2.47.0; the project folder is **not** a repo | `git init` inside `tessera/` (the app folder), not in the parent |
| Docker | CLI 27.3.1 installed, **engine not running** | **You start Docker Desktop** before the first database task. It is the test database (real Postgres, needed for T1/T2/T3/T7/T9). If it will not start, fallback = a second throwaway Supabase cloud project for tests (slower; T1 still valid) |
| Supabase CLI | not installed | install as a dev dependency inside the app (`npm i -D supabase`); no global install |
| Stripe CLI | not installed | **not needed until the payments phase.** Build and prove everything with the mock provider first; install the CLI (`winget install Stripe.StripeCli`) only when I reach the Stripe step |
| Repo layout | `Nibiru Claude\` holds the blueprint and `plan\` | application goes in `Nibiru Claude\tessera\` with its own git history; a copy of `plan\` is committed to `tessera\docs\plan\` |

## 3. Build-order decisions

1. **Mock payments and rules-mode Ask are the defaults from day one**; Stripe and the Anthropic model are switched on at their phases, so a missing key never blocks progress.
2. **Order of work follows the blueprint phases P0 → P7** with the cut ladder in §57 applied by the clock.
3. **I start with P0 and P1** (foundation, then the transactional core) and stop at the `p1-gate` for your review before continuing. This is the only phase where a mistake is expensive.
4. **I write `docs/progress.md` after every task**, with real start/finish times, so the H8 velocity check uses measurements.

## 4. What only you can do (cannot be delegated to me)

| When | Action | Blocking? |
|---|---|---|
| Before P0 | Start **Docker Desktop** (wait until it says "running") | yes, for P1 tests |
| Before P0 ends | Create accounts and send me **only the non-secret identifiers**: a GitHub private repo URL (optional), a **Supabase project** (URL, publishable key, project ref) and a **Vercel project** | Supabase blocks cloud deploy only; local work proceeds without it |
| At the P1 gate | Put the **Supabase service-role key, DB password and any other secret** into `.env.local` / Vercel yourself. **Do not paste secrets into this chat** | yes, for cloud |
| At P2 (optional) | Stripe test-mode keys + install Stripe CLI | no (mock first) |
| At P6 (optional) | Anthropic API key with a spend limit | no (rules fallback) |
| At P7 | Human review of screenshots; run the rehearsals with me | yes |

## 5. Changes this file makes to earlier files

- `01` AS-9: Node 20.12.2 accepted (≥ 20.9). `02` §9.1 same.
- `08b` §59.0 step 4: default `DEMO_HOLD_SECONDS=120`.
- `10` §E: all items resolved here.

## 6. Corrections discovered while building (supersede earlier plan text)

| # | Finding | Correction |
|---|---|---|
| C-1 | Plan §17.1 / §20 assumed `alter default privileges ... revoke execute` would keep new functions private. **On Supabase it does not**: the local stack grants EXECUTE on new `public` functions to `anon`, `authenticated`, `service_role`, and PostgreSQL grants PUBLIC execute on creation, which no default privilege can remove. Found by `security-grants.test.ts` (a fresh `SECURITY DEFINER` function was callable by anon). | **Every migration ends with `select public.lock_function_privileges();`** (defined in migration 0001), followed by explicit `grant execute ... to anon, authenticated` for the few allowlisted public functions. The allowlist lives in `tests/integration/security-grants.test.ts`; a migration that forgets the sweep fails two tests (verified by mutation). |
| C-2 | Vitest 3.2.7 (Node 20.12 compatible); the latest Vitest 5 needs Node >= 20.19/22. `npm audit` reports 3 issues inside Vitest's own dependencies. | Accepted for the local test runner only; revisit when Node is upgraded. |
| C-3 | `create-next-app` 16.4.6 uses `proxy.ts`; `supabase init` now writes `config.jsonc` (not `config.toml`). | Plan file names updated by reference only. |
| C-4 | Windows: Node resolves `/tmp` to `C:\tmp`; heredocs with quotes break in bash. | Scripts write temp files inside the project; large files are written with the Write tool. |
| C-5 | **`proxy.ts` must live in `src/` when the app uses a `src/` directory** (Next 16 docs: "same level as `pages` or `app`"). In the project root it is silently ignored: no session refresh, no signed-out redirect, and the build does not list `Proxy (Middleware)`. Found by running the real server. | Lives at `src/proxy.ts`. The build output must show `ƒ Proxy (Middleware)`. |
| C-6 | **`@supabase/supabase-js` >= 2.106 requires a native WebSocket (Node 22+)** and throws at `createClient()` even if realtime is unused. This machine runs Node 20.12. Bisected: 2.105.0 is the last version that works. | Pinned exactly: `@supabase/supabase-js@2.105.0` with `@supabase/ssr@0.10.0` (its peer range `^2.100.1` includes 2.105). Revisit when Node is upgraded to 22. |
| C-7 | **Hand-written `auth.users` rows must hold empty strings, not NULL, in `confirmation_token`, `recovery_token`, `email_change`, `email_change_token_new/current`, `phone_change`, `phone_change_token`, `reauthentication_token`.** NULLs make every login fail with "Database error querying schema". Found by comparing with a real signup. | The seed writes empty strings. All seven identities verified through the real Auth API (`scripts/login-check.ts`). |
| C-8 | **Next 16 `cacheComponents` is on**: every page needs a static shell; anything reading `cookies()`, `headers()` or `searchParams` must sit inside `<Suspense>`. A session-dependent header made `next build` fail. | `AccountNav` and the page bodies read the session inside `<Suspense>`; pages build as `Partial Prerender`. |
| C-9 | **`@supabase/ssr` sets session cookies `httpOnly: false` by default** (its browser client reads them). The blueprint requires httpOnly. Tessera never reads the session in browser code. | `hardenCookie()` forces `httpOnly`, `SameSite=Lax`, `Secure` on https, in both the server client and the proxy. Browser-tested (`auth.spec.ts`), mutation-verified. |
| C-10 | The login/registration limit (10/min/IP) is real and throttled the E2E suite itself (symptom: a different test failed each run). | `LOGIN_RATE_LIMIT_PER_MINUTE` is configurable, defaults to 10, production may not exceed 20; the E2E server raises it. Verified that the default blocks from the 12th attempt in a real browser. |
| C-11 | **A volatile function in a filter forces a sequential scan and per-row calls.** `search_events` compared `tickets.issued_at` with `app_now()` (volatile): 104 ms, 90 of it in a seq scan of all tickets. Found with EXPLAIN ANALYZE, after two wrong guesses. | Capture the instant once per call (`v_now`/`v_since`) + index `tickets(issued_at)`: 3 ms. Same fix in `expire_holds`. |
| C-12 | **A NUL byte in a URL parameter crashed part of a page** (Postgres cannot hold U+0000 in text; the heading still rendered, so a weak test passed). | The URL parser strips control characters. The e2e test now asserts the results heading renders and no error boundary (`digest`) is in the HTML. |
| C-13 | **Writing control characters through a JS string puts raw bytes in source files**, which makes editors and review tools treat them as binary. Happened twice. | Use escape sequences; `tests/unit/source-hygiene.test.ts` fails if any source file contains a raw control byte. |
