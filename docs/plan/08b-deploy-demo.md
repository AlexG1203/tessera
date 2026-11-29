# TESSERA — IMPLEMENTATION PLAN
## PART VII-B — Deployment, security, demo scripts, readiness (sections 58–60)

---

## 58. Deployment, security, reliability

### 58.1 Environments (hard separation)

| Environment | Purpose | `APP_ENV` | Supabase | Payments | Ask | Demo data |
|---|---|---|---|---|---|---|
| **local** | development + all automated tests | `local` | local Docker stack | `mock` | `rules` (stub in tests) | seeded by script |
| **demo** (deployed `main`) | the live demonstration | `demo` | **one cloud project dedicated to the demo** | `mock` or `stripe` (test keys) | `model` or `rules` | seeded; `seed:reset` before each demo |
| **preview** (Vercel branch deploys) | review only | `demo` | **same demo project** or a second throwaway project (never a project with real data) | `mock` | `rules` | shared; may be reset by anyone |
| **production** | **outside the prototype** | `production` | separate project | `stripe` live (not provided) | — | **no demo accounts, no seed, no mock, no demo flags** |

Rules: (1) three separate Vercel env-var groups (Development / Preview / Production) so a preview can never receive production secrets; (2) `app_settings.environment` is set once per Supabase project by the runbook (`demo` in the demo project, `production` in any real project) and **`app_env()` defaults to `production` when unset** (safe default); (3) `lib/config/env.ts` refuses `APP_ENV=production` combined with `mock`, `DEMO_*`, `SEED_*`, `MOCK_*`, `DEMO_DOOR_ALWAYS_OPEN=true`; (4) `demo_reset()` and the seed refuse `production`; (5) the login "Demo accounts" panel and the footer "Demo status" render only when `APP_ENV ≠ production`; (6) a **pre-deploy check** (`scripts/predeploy-check.ts`, §58.9) fails the production deploy if any `.demo.test` auth user exists.

### 58.2 Local development

`npm run db:start` → `npm run db:reset` → `npm run db:types` → `npm run seed` → `npm run dev`; in a second terminal `npm run jobs:tick` (expire/retry/reconcile every 30 s) and, when testing Stripe, `npm run stripe:listen`. Local `.env.local` uses `PAYMENT_PROVIDER=mock`, `ASK_MODE=rules`, `DEMO_HOLD_SECONDS=90`, `DEMO_DOOR_ALWAYS_OPEN=true`. Tests use their own env (`tests/.env.test`) with `MOCK_DELAY_MS=0`.

### 58.3 Supabase configuration (cloud demo project)

| Item | Setting |
|---|---|
| Region | closest to the Vercel function region (e.g., Frankfurt `eu-central-1` ↔ Vercel `fra1`) |
| Auth → Providers → Email | enabled; **Confirm email OFF** (demo only; BP L484); minimum password length 8 |
| Auth → URL configuration | Site URL = demo domain; additional redirect URLs for previews if used |
| Auth → rate limits | leave defaults; app adds its own limiter (R-25) |
| Extensions | `pgcrypto`, `pg_trgm`, `unaccent`, `pg_cron` (enable in Database → Extensions) |
| API | expose schema `public` only; `max_rows` 1000 |
| Storage | bucket `event-images` public-read, 5 MB limit, MIME `image/jpeg,image/png,image/webp` (created by migration 0013) |
| Keys | publishable/anon → `NEXT_PUBLIC_SUPABASE_ANON_KEY`; **service role/secret → Vercel server env only** |
| Network | DB direct connection string used **only** from your machine (seed/tests); restrict via Supabase network restrictions if available |
| Backups | see §58.10 |

### 58.4 Migration deployment

`npx supabase login` → `npx supabase link --project-ref <ref>` → `npm run db:push` (applies pending files in timestamp order; **dry-run first with `npx supabase db push --dry-run`**) → run `supabase/manual/environment.sql` (`insert into app_settings values ('environment','demo') on conflict (key) do update set value=excluded.value;`) once → run `supabase/manual/cron.sql` (R-09). **Never edit an applied migration.** After pushing, run the **remote-safe subset** of tests against the cloud DB only if you accept test data in the demo project (default: **do not**; tests run locally). Run `security-grants` and the RLS-enabled-on-all-tables probe against the remote with a read-only script `scripts/predeploy-check.ts`.

### 58.5 Seed deployment

From your machine: set `SUPABASE_DB_URL` (direct) and `APP_ENV=demo` in a **local** shell, then `npm run seed:reset -- --yes`. The seed uses direct Postgres for speed and the Auth admin API (service key) for users. Total runtime target ≤ 6 min over the internet. Never run it from Vercel. Upload optional images from `scripts/seed/assets/` to the `event-images` bucket (the seed does this when files exist).

### 58.6 Vercel configuration

| Item | Value |
|---|---|
| Framework | Next.js; Node 22; region `fra1`; build `next build`; install `npm ci` |
| Env vars | all of §13 per environment; **mark every secret "Sensitive"**; `NEXT_PUBLIC_*` only the three allowed |
| Function limits | `export const maxDuration = 30` on `/api/webhooks/stripe`, `/api/internal/*`; `10` on `/api/ask`; default elsewhere |
| Runtime | `nodejs` for every route using jose/Stripe/pg-free libs; **no Edge** for token/payment code |
| Cron | `vercel.json` as in §21.11 (Pro: per minute; Hobby: daily only + `pg_cron` per minute, R-09). Vercel injects `Authorization: Bearer $CRON_SECRET` automatically when `CRON_SECRET` is set — **the same variable name is used** |
| Domains | the default `*.vercel.app` URL is enough; HTTPS is required for camera access in `/door` |
| Preview protection | enable Vercel Authentication for previews (so fictional data is not public) |

**Security headers** (`next.config.ts` → `headers()`), applied to all routes:

| Header | Value |
|---|---|
| `Content-Security-Policy` | `default-src 'self'; script-src 'self' 'nonce-<per-request>' https://js.stripe.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://<project>.supabase.co; font-src 'self'; connect-src 'self' https://<project>.supabase.co https://api.stripe.com; frame-src https://js.stripe.com https://hooks.stripe.com; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'` (nonce generated in `proxy.ts`; **VERIFY at P7:** nonce-based CSP forces dynamic rendering — acceptable here; if Lighthouse or hydration suffers, fall back to `script-src 'self' 'unsafe-inline' https://js.stripe.com` and record it in README "Known limits") |
| `X-Content-Type-Options` | `nosniff` |
| `Referrer-Policy` | `strict-origin-when-cross-origin` |
| `Permissions-Policy` | `camera=(self), microphone=(), geolocation=(), payment=(self "https://js.stripe.com")` — **camera must stay allowed for `/door`** (a blanket `camera=()` would silently break scanning) |
| `Strict-Transport-Security` | `max-age=63072000; includeSubDomains` (Vercel serves HTTPS; set explicitly) |
| `X-Frame-Options` | `DENY` (belt and braces with `frame-ancestors`) |
CSRF (BP L775): SameSite=Lax cookies (library default) **plus** `assertSameOrigin()` on every non-GET `/api` route (Origin must equal one of `ALLOWED_ORIGINS`, absent Origin allowed only for same-site fetch with `Sec-Fetch-Site: same-origin`), JSON-only content type; webhook and cron are authenticated by signature/bearer instead.

### 58.7 Stripe test-mode setup (manual, P2)

1. Stripe Dashboard (test mode) → Developers → API keys → copy `pk_test_…` and `sk_test_…`.
2. Local: `stripe login`; `npm run stripe:listen` prints `whsec_…` → `.env.local`.
3. Deployed: Developers → Webhooks → **Add endpoint** `${SITE}/api/webhooks/stripe`; events: `payment_intent.succeeded`, `payment_intent.payment_failed`, `payment_intent.canceled`, `payment_intent.processing`, plus the refund events your API version emits (**VERIFY the exact names**); copy the signing secret into the Vercel env.
4. Pin `apiVersion` in `lib/payments/stripe.ts` to the version shown in the dashboard.
5. Test cards: `4242 4242 4242 4242` (success), `4000 0000 0000 0002` (decline), `4000 0000 0000 9995` (insufficient funds), `4000 0025 0000 3155` (requires 3-D Secure — **not supported** by `allow_redirects:"never"` in this build; do not demo).
6. Manual checklist (§60): one successful purchase, one decline-then-success, one webhook replay from the dashboard (must be a no-op), one refund path via `request_refund` + retry job.

### 58.8 Anthropic configuration

`ANTHROPIC_API_KEY` as a Sensitive Vercel env; set a **monthly spend limit** in the Anthropic console; model `claude-opus-5-5` via `ANTHROPIC_MODEL` (R-26); timeouts 3 s, `maxRetries: 0`; the route never logs the query beyond a hash and length. If the key is missing/invalid the route silently runs rules mode with the chip. Demo plan B: set `ASK_MODE=rules`.

### 58.9 Secret management, logging, errors, rate limiting

| Topic | Implementation |
|---|---|
| Secrets | only in Vercel env (Sensitive) and your password manager; `.env.local` git-ignored; **rotation runbook** in README: Supabase service key, Stripe secret/webhook, Anthropic key, `CRON_SECRET`, QR keypair (add `kid`, 24 h overlap, §25.1) |
| Server-only enforcement | `import "server-only"` in `admin.ts`, `sign.ts`, `stripe.ts`, `model.ts`, `env.ts`; ESLint restricted imports; `check-bundle.ts` scans `.next/static` for `service_role`, `sk_test`, `sk_live`, `whsec_`, `QR_SIGNING`, `ANTHROPIC_API_KEY` and 40-char base64 blobs matching the private key prefix; run in CI and before deploy |
| Logging | one JSON line per request (`ts, request_id, route, method, status, ms, user_id|null`) plus structured `error` lines; **never log**: bodies, tokens, emails, card data, Stripe payloads, Ask query text (log `len` + sha256 prefix). Vercel log drain not required |
| Error handling | handler maps errors to the single error shape (§21.1); unexpected exceptions → 500 `internal_error` with `request_id`; UI shows the friendly message + "Details" with the request id; **no stack traces to clients**; unhandled promise rejections logged |
| Failure safety | every money/stock mutation is one SQL transaction (no partial states); provider calls are outside transactions with idempotent replay (§19.1); deadlock/serialization (`40P01/40001`) get one automatic retry |
| Rate limiting | in-process token bucket (§21.1, R-25), documented as best-effort on serverless; Supabase Auth has its own limits; for the demo it only guards accidental loops |
| Predeploy script | `scripts/predeploy-check.ts` (service-role read-only): `app_env()` matches `APP_ENV`; no `.demo.test` users when `production`; RLS enabled on all tables; grants whitelist; env schema valid; bundle scan clean |

### 58.10 Backup and operational notes

Prototype data is **disposable and reproducible** (`seed:reset`); real backups are out of scope. Supabase takes daily backups on paid plans; **point-in-time recovery is a production requirement** (BP L778). Document in README: "Do not store real personal data in this prototype." Reconciliation is on demand + daily and is **not production monitoring** (BP L638).

### 58.11 How each requested guarantee is met (the "ensure" list)

| Guarantee | Mechanism | Verified by |
|---|---|---|
| Service-role keys server-only | `server-only`, ESLint rule, bundle scan, Vercel Sensitive vars | X8 |
| Webhooks signature-verified | `stripe.webhooks.constructEvent` on the raw body before any DB call | X3 |
| Webhooks idempotent | `webhook_events` PK + `processed_at`, same-transaction processing, unique tickets | T2 |
| QR signing keys protected | server-only env; never logged or returned; per-environment keypairs; rotation by `kid` | T8, X8 |
| Permissions enforced server-side | handlers + definer functions re-check; no client role | T9, AUTH-* |
| DB protected by RLS | RLS on all tables, deny-by-default, column grants, guard triggers | T9 |
| AI output validated | Zod `.strict()` + grounding against DB vocabulary; model result never rendered | T14 |
| User input validated | Zod on every handler; parameterised SQL only; CSV escaper; `safeNext` | T11, T13, X7 |
| Sensitive data not exposed to Door clients | `door_lookup` returns `Luca P.`, tier, code, status only; no email/order/payment; wrong-event/invalid responses carry no holder data | T9 #19, §21 #22–25 |
| Demo credentials not usable in production | seed/reset refuse production; panel hidden; predeploy check; no admin password | SEED-3/4 |

### 58.12 Limitations that remain outside the prototype (README "Known limits" — shown before the demo)

No real payouts or Stripe Connect · no production tax/VAT engine (prices are VAT-inclusive placeholders) · **no real email delivery** (no confirmation, invitation or notification e-mails; invite links are copied manually) · **no offline Door mode or sync** (online only; offline metadata cache of the wallet is display-only, R-07) · **no admin console** (`is_platform_admin` is a seeded flag only) · **no production-grade reconciliation monitoring** (on-demand script + daily cron) · **no ticket transfers** (R-01; `credential_version` is ready) · **no wallet passes** · no refund-request UI (R-24) · no organizer onboarding or team invitation UI (R-02) · no EPS integration (R-06) · no offline-safe rate limiting or waiting room for hot on-sales · 3-D Secure/redirect payment methods not supported · single currency (EUR) · English only · fictional data only.

---

## 59. Demo scripts (executable; each step lists exact UI and backend behaviour)

### 59.0 Pre-flight (15 min before; every time)

| # | Action | Expected |
|---|---|---|
| 1 | `npm run seed:reset -- --yes` (**within 24 h of the demo**, R-10) | assertions A1–A16 pass; prints chips: payments `mock`/`stripe`, Ask `model`/`rules`, hold seconds, door window |
| 2 | Open the footer "Demo status" on the deployed site | matches the printed values; chips visible where active |
| 3 | Browsers: **A** (Maya), **B** (Luca, private window), **C** (Dani + later Mihai, private window), **D** (Tudor, phone or private window); all signed out, cookies cleared | clean state |
| 4 | Hold length: **`DEMO_HOLD_SECONDS=120` is the decided default (00-final-decisions R-05)**; use 90 (BP example) once rehearsed, or up to 150 if you move slowly between browsers (BP says "for example 90"; the Crew steps 4–7 involve two logins and two payments, so rehearse and choose) | chip "Demo hold: N s" |
| 5 | Have `npm run demo:tokens` ready in a terminal (Scenario 3) | prints a block of fresh tokens; regenerate on Enter |
| 6 | Disclose aloud: **mock payments** (if mock), **rules-only Ask** (if rules), **shortened demo hold**, **disabled entry-window check**, **fictional data**; offline Door, transfers, Copilot, admin console are not shown (BP L959) | |
| 7 | Dates: confirm today is **between Sun 29 Nov and Sat 5 Dec 2026** (N = 0). Otherwise use the regenerated sentences from `demo-queries.generated.json` (R-10) | |

### 59.1 Scenario 1 — Attendee (target 3 min; BP L844–859)

| Step | Action | Expected UI | Expected backend |
|---|---|---|---|
| 1 | Browser A: open `/` | Hero (Nocturne), AskBar, rails; < 2 s | `search_events` for rails; `is_featured` hero |
| 2 | Click the Ask example **"electronic in Bucharest this weekend under 40 euros"** → `/ask` | Chips: *Electronic · Bucharest · 4–6 Dec 2026 · Under €40*; results **exactly**: **1. Nocturne: Warehouse 07 — from €29.52 ("Early Bird sold out; 60 General Admission left")**, **2. Concrete Sunrise — from €16.00**; reason lines; **not** Halcyon/Lowlight/Mercury; mode chip if rules | `ask()` → (model or rules) → Zod → resolved filters → `search_events` → rank by sold-last-7-days (120 vs 25) |
| 3 | Open Nocturne | Lineup; Early Bird **Sold out**, General Admission **60 left**, Fast Lane **50 left**; all-in prices **23.28 / 29.52 / 42.00** | `get_availability` live |
| 4 | Select **3 × General Admission**, click **Buy with friends** (sign in as **Maya** when prompted; the selection is restored after login) | Plan page `/plans/<id>`: 3 seats (host claimed, 2 open), invite link, shared countdown. **GA shows 57 left** (another tab/browser) | `create_crew_plan`: 1 hold, 3 items qty 1, 3 seats |
| 5 | Browser B (Luca): paste invite link → **Join this plan** → login as Luca → seat claimed → **Pay** (mock card `4242 4242 4242 4242`) | Luca's seat → *Paid* in **both** browsers within 3 s; other seat still open; timers agree (±2 s) | `claim_seat`; `create_seat_order`; `begin_payment`; mock events → `apply_payment_event` → one ticket, seat `paid` |
| 6 | Browser A (Maya): **Pay** her seat | Order shows *Confirming your payment…* then *Paid*; seat *Paid* | same path; hold `partially_consumed` |
| 7 | **Wait for the demo hold to expire** (do nothing; the third seat is unclaimed) | Open seat → *Released*; plan badge **Partially completed**; **GA shows 58 left**; two paid tickets untouched | lazy expiry on poll + `pg_cron` sweep: `_release_item('expired')`, `_refresh_plan_status` |
| 8 | Maya: `/account/tickets` → open the ticket | Status **Valid**; QR with countdown ring; **QR visibly changes after ~45 s**; footnote about refresh/screenshot honesty | `GET /api/tickets/:id/token` every ~45 s |

**Single-buyer variation (also demo it; the default path):** Maya → `/events/concrete-sunrise` → 1 × General Admission (€16.00 all-in) → **Get tickets** → checkout (hold timer, summary: price + fee = **€16.00**) → pay with `4242…` → *Confirming…* → *Paid* → tickets in wallet with no manual refresh. Backend: `reserve_inventory` → `create_order` → `begin_payment` → mock events.
**Success criteria (BP L859):** the five Ask queries return the exact expected events (verify them all once in rehearsal); GA moves **60 → 57 → 58**; the timer runs on both browsers; tickets appear without a manual refresh; the QR changes; no order exists without a payment attempt.
**Fallbacks:** hold too short → raise `DEMO_HOLD_SECONDS` (env) and redeploy; Crew flaky at H34 → skip steps 4–7 and say so (BP L955); Stripe down → mock chip.

### 59.2 Scenario 2 — Organizer (target 4 min; BP L861–876)

| Step | Action | Expected | Backend |
|---|---|---|---|
| 1 | Browser C: `/login` → **dani@nocturne.demo.test / Demo!2026** | Redirect to `/studio` (membership) | `resolveDestination` → org membership |
| 2 | Overview | KPIs for Nocturne Collective; sales chart (8 weeks) with **Target pace** band; pace card **"1,090 of 1,200 sold"** (state label per §35.2 — *On pace* through 2 Dec, *Behind* from the afternoon of 3 Dec; say it plainly if asked — it is arithmetic, not a forecast) | `studio_overview` |
| 3 | **New event** → wizard: title **Spring Open Mic**, category **culture**, venue **Cluj Cultural Hall** (cap. 300), date **Sat 13 Mar 2027 19:00–21:30**, refund policy; watch **"Saved 14:32"** after each step | draft created at once; autosave indicator after each step | `POST/PATCH /api/studio/events` with `version` |
| 4 | Step 5 **Tickets**: add *General* €12 × **350** → blocked: **"Tiers total 350; venue capacity is 300."**; change to **300** → accepted | capacity meter turns green; Continue enabled | `ticket_types_guard` + Zod |
| 5 | Step 7 **Review & publish**: checklist lists any blocker (e.g., add a description); fix; **Publish** | checklist empty → *Published*; open `/explore` (browser A): the event is listed; Ask `culture in Cluj` finds it | `publish_event` |
| 6 | Browser A as Maya: open **Spring Open Mic** → buy 1 ticket (mock) | purchase completes, no manual DB step | normal single-buyer path |
| 7 | Studio → event → **Attendees** | **Maya's order appears within 5 s** with ticket *Valid* and order *Paid*; **Export CSV** downloads | `studio_attendees` poll; `export.attendees` audit row |
| 8 | Private window: **mihai@nocturne.demo.test** → `/studio` | read-only banner; no edit/publish/export; direct PATCH/publish returns 403 (show with the browser network tab or skip) | RLS + handler |

If Should items were built: duplicate the event (S3); channel split (S4/S6) after opening `?ref=instagram`.
**Success criteria (BP L876):** the created event is purchasable without manual steps; capacity check blocks the invalid total; the viewer cannot write; no other organization's data is visible (try changing `?org=` to a foreign id → 404).

### 59.3 Scenario 3 — Door (target 2 min; BP L878–893)

| Step | Action | Expected | Backend |
|---|---|---|---|
| 1 | Browser D: login **tudor@nocturne.demo.test** | redirect to `/door/<Nocturne id>` | `event_staff` |
| 2 | Scanner screen | camera view (if HTTPS + permission) + paste field; occupancy **0 / 1,200**; chip "Demo: entry window check disabled" | `door_occupancy` |
| 3 | Paste **Maya's current token** (from her wallet on a phone/second browser, or the `demo:tokens` block) | **Green full-screen "Valid — Maya R., General Admission"**; occupancy **1** | `verifyTicketToken` → `check_in` → `entered` |
| 4 | Paste/scan the **same token again** | **Red "Already entered"** with **first scan time and gate** | partial unique index; `duplicate` row |
| 5 | Paste the **expired** token (`demo:tokens`, signed 120 s ago) | **Amber "Code expired — ask the guest to refresh"** | `expired` before any DB read; `invalid/expired` row |
| 6 | Paste the **refunded ticket's** token (`demo:tokens`, minted with the version the holder had before the refund) | **Red "Refunded or cancelled ticket — do not admit"** | live status check → `refunded` (status is checked before the version) |
| 7 | **Lookup** tab: type `luca` | Luca P.'s ticket found (name, tier, short code, status) — **no list downloaded** | `door_lookup` (minimal fields) |
| 8 | Open Luca's result → **Manual entry** (lead) → reason "Phone not working" | requires reason (≥ 3 chars); **green** result; occupancy **2**; audit entry | `check_in(method=manual)` + `audit_log` |
Optional extra: scan a token for a **different event** (a ticket of Concrete Sunrise from `demo:tokens`) → **Wrong event** (no holder shown).
**Success criteria (BP L893):** duplicate always shows the first scan's time and gate; expired and refunded rejected; another event → wrong event; occupancy equals `entered` rows; lookup returns minimal fields. **No offline step** (not built).
**Timing note:** tokens live 60 s — generate them **at the moment of use**; paste immediately. For a smoother demo run `demo:tokens` on Enter before each paste.

### 59.4 Repeatable reset between runs

`npm run seed:reset -- --yes` (3–6 min) → clear browser sessions (private windows) → re-run pre-flight steps 2–4. For rapid rehearsal a **soft reset** of only transactional state is not provided (it would risk invisible drift); use full reset. Never fix state by hand during a demo (BP L870, L876).

---

## 60. Final readiness checklist

Mirrors BP L1004–1019 and adds this plan's gates. Tick only with evidence (test output or a screenshot saved in `docs/proof/`).

**Foundation**
- [ ] Repo, Vercel and Supabase created; env vars set; **no secret prefixed `NEXT_PUBLIC`**; bundle scan (X8) clean
- [ ] `AGENTS.md`, `docs/progress.md`, `docs/plan/*` committed
**Database**
- [ ] Migrations applied from zero (local) and pushed (cloud): tables, constraints, partial unique indexes (`check_ins_one_entry`, `(plan_id,user_id)`), RLS on **all** tables, functions `reserve_inventory`, `create_order`, `begin_payment`, `apply_payment_event`, refund functions, `check_in`, `expire_holds`, crew functions, `publish_event`, `search_events`
- [ ] `app_settings.environment` set (`demo`); `pg_cron` jobs scheduled (or Vercel Cron configured)
**Tests**
- [ ] **T1–T9 green** (`npm run gate -- p1/p4/p5`) and `invariant_violations()` empty after the full suite
- [ ] X1 lock-order stress, X2, X3, X5, X8, X9 green
- [ ] T10, T11, T12, T13, T14, T15 green
**Product**
- [ ] Seed runs from empty and passes A1–A16 including the **five Ask queries** (rules and stub-model)
- [ ] Seven identities verified: logins and redirects (§34.3); permission checks (AUTH-3)
- [ ] Stripe test webhook configured (or mock-only chip shipped and recorded); one real test purchase and one webhook replay (no-op) done
- [ ] Signing key generated with `kid`; JWKS reachable; token expiry and ~45 s refresh verified in the browser
- [ ] Crew Plan across two browsers incl. expiry with the demo hold (or removed from the demo and declared)
- [ ] Ask passes the five queries with the **model** (`ask:live` log saved with latency) **and** rules
- [ ] Studio: event created in the wizard is published, found in Explore and Ask, purchasable; attendee appears ≤ 5 s; CSV downloads and is audited
- [ ] Door: duplicate, expired, refunded, wrong-event, lookup, manual entry verified; camera tested on a phone over HTTPS (or paste-only declared)
**Quality**
- [ ] Responsive pass at 390/768/1280 (human reviewed); axe: no serious/critical (T18); Lighthouse mobile performance ≥ 85 on `/` and an event page
- [ ] `npm run proof` passes **twice consecutively** (T16)
- [ ] Rehearsed all three scenarios **twice from a clean `seed:reset`**
**Honesty**
- [ ] Demo banner + fictional-data notice visible; chips visible for mock/rules/short hold/door-open
- [ ] README "Known limits" (§58.12) present; no screen implies transfers, offline Door, Copilot, admin console, real payouts, or EPS integration
- [ ] `predeploy-check` run against the deployed environment

Next: **PART VIII** — `09-optional-and-roadmap.md` (sections 61–64), then **`10-traceability-and-audit.md`** (consistency audit of this plan and the Blueprint-to-Implementation Traceability Matrix).
