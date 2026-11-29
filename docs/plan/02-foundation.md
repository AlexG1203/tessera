# TESSERA — IMPLEMENTATION PLAN
## PART II — Technical Foundation (sections 9–15)

> Conventions as in Part I. Commands are for **Windows 11 + PowerShell** (the environment of this machine); POSIX equivalents are noted only where they differ. Anything that depends on a tool version is marked **VERIFY** — check it at P0 and record the exact version in `README.md`.

---

## 9. Prerequisites

### 9.1 Software on the development machine

| Tool | Version | Needed for | Required at | Note |
|---|---|---|---|---|
| Node.js | **≥ 20.9 required; this machine has 20.12.2 and it is accepted** (22 LTS preferred if ever upgraded) | everything | P0 | `node -v` |
| npm | 10+ (ships with Node 22) | package manager **[TD]**: npm, because Vercel and `create-next-app` default to it and the agent needs one lockfile | P0 | do not mix pnpm/yarn |
| Git | 2.40+ | version control | P0 | add `.gitattributes` with `* text=auto eol=lf` (Windows line endings otherwise break SQL/shell diffs) |
| Docker Desktop (WSL2 backend) | current | **local Supabase** (`supabase start`), real Postgres for T1/T2/T3/T7/T9 | P0 | **[TD]** local Postgres is the test target; cloud Supabase is staging/demo only. If Docker is unavailable on this machine, use a *second, throwaway cloud Supabase project* for tests (slower, T1 still valid) |
| Supabase CLI | current | migrations, local stack, type generation | P0 | installed as a **devDependency** (`npx supabase …`), no global install needed |
| Stripe CLI | current | local webhook forwarding (`stripe listen`), trigger test events | P2 | optional if `PAYMENT_PROVIDER=mock` all along; **manual install** (winget: `winget install Stripe.StripeCli`) |
| Vercel CLI | current | optional (`vercel env pull`, `vercel dev`) | P0/P7 | optional; the GitHub integration suffices |
| Playwright browsers | bundled | T16–T18 | P0 | `npx playwright install chromium webkit` (Chromium for scenarios, WebKit for a mobile-Safari smoke) |
| VS Code / Claude Code | — | authoring | — | — |

### 9.2 Accounts and credentials (manual — cannot be delegated to the agent)

| Service | What to create | Output you must record | When |
|---|---|---|---|
| GitHub | private repo `tessera` | remote URL | P0 (min 0–15) |
| Supabase (cloud) | one project, region **close to Vercel region** (e.g., `eu-central-1` Frankfurt) | project ref, URL, publishable/anon key, service-role/secret key, DB password, DB URL (pooler + direct) | P0 |
| Vercel | project linked to the GitHub repo | project URL | P0 |
| Stripe | account in **test mode** | `pk_test_…`, `sk_test_…`; later `whsec_…` | P2 (at H8, before checkout) — **must not block P1** |
| Anthropic | API key with a spend limit | `ANTHROPIC_API_KEY` | P6 (H30) — **must not block earlier phases** |

Credential safety rules **[BP L770]**: only `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` (publishable by design) and `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` may carry the `NEXT_PUBLIC_` prefix. Everything else is server-only. `.env.local` is git-ignored; `.env.example` is committed with placeholders only.

## 10. Development environment

| Concern | Decision |
|---|---|
| Repo location **[TD]** | `C:\UBB\Proiecte Personale\Nibiru Claude\tessera\` is the application repo (own `.git`). `plan\` and the blueprint stay **outside** the repo, one level up. A copy of the plan may be committed to `tessera/docs/` for the coding agent |
| Local stack | `npx supabase start` → local Postgres 54322, API 54321, Studio 54323. Next dev server on 3000 |
| Databases | **local** (dev + all automated tests) · **cloud "demo/staging"** (deployed demo, `APP_ENV=demo`) · *production is out of prototype scope* (`APP_ENV=production` must refuse seed/reset/mock — §58) |
| Two DB connections | (1) HTTP via `supabase-js` (RLS-aware, app runtime). (2) **Direct Postgres** (`SUPABASE_DB_URL`, library `pg`) used **only** by seed, tests and `demo_reset`, never by the deployed app |
| Time | server stores `timestamptz` UTC; all human-facing date logic uses `Europe/Bucharest` (AS-7) |
| Windows specifics | run scripts through `npm run …` (cross-platform); no Bash-only syntax in `package.json`; keep repo path short; Docker Desktop must be running before `db:start` |

## 11. Project initialization

### 11.1 Commands (run in order; P0, H0–H1)

```powershell
# 0) Verify tools
node -v ; npm -v ; git --version ; docker --version

# 1) Create the Next.js app (App Router, TypeScript, Tailwind, ESLint, src/ dir)
cd "C:\UBB\Proiecte Personale\Nibiru Claude"
npx create-next-app@latest tessera --ts --tailwind --eslint --app --src-dir --import-alias "@/*" --use-npm --turbopack
#   If a flag is rejected on your version, drop it and answer the prompts:
#   TypeScript yes · ESLint yes · Tailwind yes · src/ yes · App Router yes · Turbopack yes · alias @/* · React Compiler NO
cd tessera
git add -A ; git commit -m "chore: scaffold Next.js app"

# 2) shadcn/ui
npx shadcn@latest init            # base color: neutral; CSS variables: yes
npx shadcn@latest add button input label textarea select checkbox switch radio-group tabs dialog alert-dialog sheet dropdown-menu popover tooltip skeleton badge table separator sonner form slider progress

# 3) Runtime dependencies
npm i @supabase/supabase-js @supabase/ssr zod jose stripe @stripe/stripe-js @stripe/react-stripe-js @anthropic-ai/sdk framer-motion recharts lucide-react qrcode html5-qrcode date-fns @date-fns/tz react-hook-form @hookform/resolvers server-only

# 4) Dev dependencies
npm i -D supabase vitest tsx pg @types/pg @types/qrcode @playwright/test @axe-core/playwright prettier prettier-plugin-tailwindcss

# 5) Supabase local project
npx supabase init                 # creates supabase/ (config.toml, migrations/)
npx supabase start                # prints API URL, anon key, service_role key, DB URL — copy them into .env.local

# 6) Playwright browsers
npx playwright install chromium webkit

# 7) Environment
Copy-Item .env.example .env.local   # then fill values (section 13)
npm run keys:generate               # writes the QR signing key lines to paste into .env.local
```

### 11.2 Version-sensitive notes (VERIFY at P0)

| Topic | Rule |
|---|---|
| Next.js **middleware file** | On Next 16 the request-interception file is **`proxy.ts`** (`export function proxy` / default); on Next 15 it is **`middleware.ts`**. Use whichever the scaffolded version documents; this plan calls it "the **proxy**" |
| Dynamic APIs | `params`, `searchParams`, `cookies()`, `headers()` are **async** (`await`) |
| Tailwind | The scaffold ships **Tailwind v4** (CSS-first: tokens in `@theme` inside `globals.css`, no `tailwind.config.ts`). If it scaffolds v3, put the same tokens in `tailwind.config.ts` `theme.extend` |
| Supabase keys | Dashboard may show new **publishable/secret** keys instead of legacy anon/service_role. Either works: store the publishable one in `NEXT_PUBLIC_SUPABASE_ANON_KEY` and the secret one in `SUPABASE_SERVICE_ROLE_KEY`. Never rename env vars in code |
| Zod ↔ Anthropic helper | `@anthropic-ai/sdk/helpers/zod` (`zodOutputFormat`) has a Zod version range; install the Zod major that the helper's peer range accepts and **pin it** |
| Stripe events | Confirm names in the Stripe dashboard when creating the webhook (§23.3); `refund.updated`/`refund.failed` vs legacy `charge.refunded` |
| `jose` | Use the Node runtime for every token route; `EdDSA` with Ed25519 keys |

### 11.3 TypeScript, lint, format

- `tsconfig.json`: `"strict": true`, `"noUncheckedIndexedAccess": true`, `"noImplicitOverride": true`, `"exactOptionalPropertyTypes": false` (too noisy with Supabase types), path alias `@/*` → `src/*`.
- ESLint: Next default flat config + rules **[TD]**: `no-restricted-imports` banning `@/lib/supabase/admin` and `@/lib/tokens/sign` from any file under `src/components/**`, `src/features/**/components/**` and `"use client"` files (build-time guard for "service role never in client bundles"); `@typescript-eslint/no-floating-promises`.
- Prettier: `{ "singleQuote": false, "semi": true, "printWidth": 100, "plugins": ["prettier-plugin-tailwindcss"] }`.
- Scripts `typecheck` (`tsc --noEmit`), `lint`, `format` run in CI/pre-push.

### 11.4 `package.json` scripts (contract used by the rest of this plan)

| Script | Command | Purpose |
|---|---|---|
| `dev` | `next dev --turbopack` | local app |
| `build` / `start` | `next build` / `next start` | production build |
| `lint` / `typecheck` / `format` | as above | quality |
| `db:start` / `db:stop` | `supabase start` / `supabase stop` | local stack |
| `db:reset` | `supabase db reset` | re-apply all migrations to the **local** DB (no seed) |
| `db:push` | `supabase db push` | apply migrations to the **linked cloud** project |
| `db:types` | `supabase gen types typescript --local > src/lib/supabase/database.types.ts` | typed DB |
| `keys:generate` | `tsx scripts/gen-qr-keys.ts` | Ed25519 key pair + `kid` |
| `check:env` | `tsx scripts/check-env.ts` | validates env with the Zod schema (also run in `next build` via `src/lib/config/env.ts`) |
| `seed` | `tsx --env-file=.env.local scripts/seed/index.ts` | seed onto an **empty** DB |
| `seed:reset` | `tsx --env-file=.env.local scripts/seed/reset.ts` | `demo_reset()` + `seed` (demo env only) |
| `seed:assert` | `tsx --env-file=.env.local scripts/seed/assertions.ts` | T15 assertions alone |
| `demo:tokens` | `tsx --env-file=.env.local scripts/demo-tokens.ts` | fresh tokens for the Door demo (R-29) |
| `jobs:tick` | `tsx --env-file=.env.local scripts/jobs-tick.ts` | local loop calling expire/retry/reconcile every 30 s |
| `stripe:listen` | `stripe listen --forward-to localhost:3000/api/webhooks/stripe` | local webhooks |
| `test:unit` | `vitest run tests/unit` | T8, T11, T12, T13, T14(unit) |
| `test:int` | `vitest run tests/integration --pool=forks --no-file-parallelism` | DB tests (serial files, concurrency inside tests) |
| `test:e2e` | `playwright test tests/e2e` | T16, T17 |
| `test:a11y` | `playwright test tests/e2e/a11y.spec.ts tests/e2e/responsive.spec.ts` | T18 |
| `test` | `npm run test:unit && npm run test:int` | pre-push gate |

### 11.5 Git workflow **[TD]**

Trunk-based on `main`; commit at the end of every task (≈ 15–60 min). Branch only for risky work (`feat/crew-plans`). Tag each phase gate (`p1-gate`, …). Vercel deploys `main` to the demo URL and every branch to a preview that **must** use the staging env set (`APP_ENV=demo`) — never a production env.

## 12. Complete dependency inventory

| Package / service | Purpose | Why needed (BP ref) | Install | Configuration required | Phase |
|---|---|---|---|---|---|
| `next`, `react`, `react-dom`, `typescript` | App framework | App Router, route handlers [L460] | create-next-app | §11.2 notes | P0 |
| `tailwindcss` + `@tailwindcss/postcss` | Styling | design tokens [L394–407] | create-next-app | tokens in `@theme` (§40) | P0 |
| shadcn/ui (copy-in components) + `class-variance-authority`, `clsx`, `tailwind-merge`, `tw-animate-css`, Radix primitives | Accessible primitives (dialog, sheet, select…) | Modal/Sheet/ConfirmDialog/Stepper bases [L439] | `shadcn init/add` | `components.json`; restyle to Tessera tokens | P0 |
| `lucide-react` | Icons, 1.5 px stroke, 16/20/24 | [L389] | npm i | wrapper `Icon` forcing `strokeWidth={1.5}` | P0 |
| `framer-motion` | Motion (tier lift, QR unmask, number counts) | [L452] | npm i | `MotionConfig reducedMotion="user"` in root layout | P2 (used first by tier card) |
| `recharts` | Sales chart | SalesChart [L437] | npm i | client component, `ResponsiveContainer` | P3 |
| `@supabase/supabase-js`, `@supabase/ssr` | DB/Auth clients, cookie sessions | [L686] | npm i | 3 clients (§14) | P0 |
| `supabase` (CLI, dev) | migrations, local stack, types | SQL migrations, generated types [L468] | npm i -D | `supabase/config.toml` (§11.6) | P0 |
| `zod` | Request/response/env validation, shared with client | "Zod on every handler" [L649, L771] | npm i | one `schemas/` folder | P0 |
| `jose` | Ed25519 JWT sign/verify, JWKS | [L475, L314] | npm i | keys in env (§13) | P2 |
| `qrcode` (+ `@types/qrcode`) | Render QR | [L474] | npm i | `toString(svg)` server-side or `toCanvas` client-side | P2 |
| `html5-qrcode` | Camera scanning (BarcodeDetector not universal) | Door scan [L474] | npm i | **dynamic import only in `/door`**; paste fallback always present | P4 |
| `stripe` | Server SDK: PaymentIntents, refunds, webhook verify | [L471] | npm i | pinned `apiVersion` constant | P2 |
| `@stripe/stripe-js`, `@stripe/react-stripe-js` | Stripe Elements (card data never touches app) | [L772] | npm i | publishable key, `Elements` provider only on checkout page | P2 |
| `@anthropic-ai/sdk` | Ask Tessera model call, structured output | [L473] | npm i | server-only module `lib/ask/model.ts` | P6 |
| `date-fns`, `@date-fns/tz` | Europe/Bucharest day/week arithmetic (weekend, month, spring) | Ask date semantics R-18 | npm i | `TZDate` helpers in `lib/domain/dates.ts` | P2/P6 |
| `react-hook-form`, `@hookform/resolvers` | Wizard & checkout forms with Zod | inline validation [L176, L752] | npm i | `zodResolver(schema)` | P2 |
| `server-only` | Compile-time ban on importing server modules into client bundles | [L690] | npm i | `import "server-only"` first line of admin client, signer, anthropic, stripe, env | P0 |
| `vitest` | Unit + integration runner | T8, T11–T15 | npm i -D | `vitest.config.ts` (node env, alias `@`) | P1 |
| `pg` (+ `@types/pg`) | Direct Postgres for concurrency tests, seed, `demo_reset` | T1 needs 50 truly concurrent transactions | npm i -D | `SUPABASE_DB_URL` | P1 |
| `tsx` | Run TS scripts (seed, keys, tokens, jobs) | seed script [L786] | npm i -D | `--env-file` | P0 |
| `@playwright/test`, `@axe-core/playwright` | E2E, responsive snapshots, a11y | T16–T18 | npm i -D | `playwright.config.ts`: projects 390/768/1280, `webServer` | P7 (scaffold P4) |
| `prettier`, `prettier-plugin-tailwindcss` | Formatting | consistency for agent output | npm i -D | `.prettierrc` | P0 |
| Fonts via `next/font/google` (Fraunces, Geist Sans, Geist Mono) | Typography | [L401] | built in | variables `--font-display/ui/mono` | P0 |
| Supabase (cloud + local) | Postgres, Auth, Storage | [L460] | dashboard / CLI | extensions `pg_trgm`, `unaccent`, `pgcrypto`, `pg_cron` (R-09) | P0 |
| Stripe account + Stripe CLI | Test payments + webhooks | [L471] | — | webhook endpoint, test keys | P2 |
| Vercel | Hosting + Cron | [L476] | GitHub import | env vars, `vercel.json` | P0 |
| `leaflet`, `react-leaflet` | Map view | **S8 only** | *do not install* | — | buffer, optional |

**Deliberately not added:** ORM (Prisma/Drizzle), Redux/Zustand/TanStack Query (polling hook is 30 lines), Faker (seeded PRNG + name lists instead; fixed outputs), Upstash (in-memory limiter, R-25), Sentry/pino (structured `console.error` JSON with a request id), CSV library (hand-rolled, §41), email provider, Storybook.

### 11.6 `supabase/config.toml` essentials (local)

- `[api] schemas = ["public"]`, `max_rows = 1000`.
- `[auth] site_url = "http://localhost:3000"`, `additional_redirect_urls = ["http://localhost:3000/**"]`, `enable_signup = true`.
- `[auth.email] enable_confirmations = false`, `minimum_password_length = 8`.
- `[db.seed] enabled = false` (all seeding is TypeScript, R seed strategy §45).
- `[storage]` bucket `event-images` (public read, 5 MB limit, MIME `image/jpeg,image/png,image/webp`) declared in migration 0013 (§17), not in config.
- Cloud project: Authentication → Providers → Email → **"Confirm email" OFF**; URL configuration → Site URL = Vercel demo URL, redirect URLs include previews if used; Database → Extensions → enable `pg_trgm`, `unaccent`, `pgcrypto`, `pg_cron`.

## 13. Environment variables (`.env.example`)

Visibility key — **Public** = browser-visible by design · **Server** = server only (never `NEXT_PUBLIC_`) · **Script** = used only by CLI scripts/tests.
Environment key — L = local · D = demo/staging (deployed) · P = production (outside prototype; listed to prove the guard rails).

### 13.1 The committed `.env.example`

```dotenv
# ── Application ────────────────────────────────────────────────────────────────
APP_ENV=demo                       # local|demo|production. production REFUSES mock payments, seed, reset, demo chips
NEXT_PUBLIC_SITE_URL=http://localhost:3000
ALLOWED_ORIGINS=http://localhost:3000      # comma list; Origin check for state-changing routes
APP_REFERENCE_DATE=2026-11-30              # seed only: the Monday the demo world is anchored to
LOG_LEVEL=info

# ── Supabase ───────────────────────────────────────────────────────────────────
NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321
NEXT_PUBLIC_SUPABASE_ANON_KEY=             # publishable/anon key (public by design)
SUPABASE_SERVICE_ROLE_KEY=                 # SECRET. server only
SUPABASE_DB_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres   # scripts/tests only, never the deployed app

# ── Payments ───────────────────────────────────────────────────────────────────
PAYMENT_PROVIDER=mock                      # mock|stripe
NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=        # pk_test_...
STRIPE_SECRET_KEY=                         # sk_test_...  SECRET
STRIPE_WEBHOOK_SECRET=                     # whsec_...    SECRET (from `stripe listen` locally, dashboard when deployed)

# ── Ask Tessera ────────────────────────────────────────────────────────────────
ASK_MODE=rules                             # model|rules
ANTHROPIC_API_KEY=                         # SECRET
ANTHROPIC_MODEL=claude-opus-5-5
ASK_TIMEOUT_MS=3000

# ── Living Ticket signing (Ed25519) ────────────────────────────────────────────
QR_SIGNING_KID=k1
QR_SIGNING_PRIVATE_KEY_B64=                # SECRET: base64 of PKCS8 PEM, from `npm run keys:generate`
QR_PUBLIC_KEYS_JSON=                       # [{"kid":"k1","spki_b64":"...","not_after":null}] public keys; old kids get not_after = rotation+24h
QR_TOKEN_TTL_SECONDS=60
QR_REFRESH_SECONDS=45                      # exposed to the UI via server-rendered config

# ── Holds & payment protection (seconds) ───────────────────────────────────────
HOLD_SECONDS_CHECKOUT=600
HOLD_SECONDS_CREW=900
CREW_EXTEND_SECONDS=600
PAYMENT_PROTECT_SECONDS=600
DEMO_HOLD_SECONDS=                         # optional; when set (e.g. 90) it OVERRIDES HOLD_SECONDS_CREW only (R-05)

# ── Door ───────────────────────────────────────────────────────────────────────
MOCK_DELAY_MS=1200                         # mock provider: delay between "processing" and the final result (0 in tests); ignored when PAYMENT_PROVIDER=stripe
DEMO_DOOR_ALWAYS_OPEN=false                # true disables the entry-window check (chip shown)
DOOR_ENTRY_WINDOW_BEFORE_MINUTES=120

# ── Jobs ───────────────────────────────────────────────────────────────────────
CRON_SECRET=                               # SECRET. >= 32 random bytes. Sent as Authorization: Bearer
REFUND_MAX_ATTEMPTS=10

# ── Demo / seed (scripts only) ─────────────────────────────────────────────────
SEED_DEMO_PASSWORD=Demo!2026               # honoured ONLY when APP_ENV is local or demo
SEED_RANDOM_SEED=20261130

# ── Feature flags (server-rendered into the UI; default false = hidden, R-16) ───
FEATURE_PROMO=false                        # S1
FEATURE_ORG_PAGE=false                     # S2
FEATURE_DUPLICATE=false                    # S3
FEATURE_REFERRAL=false                     # S4
FEATURE_ANALYTICS=false                    # S6
FEATURE_MAP=false                          # S8
FEATURE_CANCEL_EVENT=false                 # S5
```

### 13.2 Variable reference

| Variable | Visibility | Used by | Purpose | L | D | P |
|---|---|---|---|---|---|---|
| `APP_ENV` | Server (+ passed to UI as a derived boolean) | env guard, demo chips, `demo_reset` guard | Hard switch that disables demo-only code outside demo | req | req | req (`production`) |
| `NEXT_PUBLIC_SITE_URL` | Public | absolute links (invite URLs, Stripe return URLs), Origin check | canonical origin | req | req | req |
| `ALLOWED_ORIGINS` | Server | `assertSameOrigin()` | CSRF layer 2 (BP L775) | req | req | req |
| `APP_REFERENCE_DATE` | Script | seed | anchor Monday (R-10) | opt | opt | **forbidden** |
| `NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Public | browser + server user-scoped clients | RLS-governed access | req | req | req |
| `SUPABASE_SERVICE_ROLE_KEY` | **Server** | `lib/supabase/admin.ts` only | bypasses RLS; webhooks, token routes, cron, SQL functions | req | req | req |
| `SUPABASE_DB_URL` | **Script** | seed, tests, `demo_reset` | direct Postgres | req | req (CI/seed machine only) | **forbidden in app runtime** |
| `PAYMENT_PROVIDER` | Server (→ UI chip) | `payments/index.ts` factory | stripe vs mock | req | req | `stripe` only |
| `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` | Public | checkout page `loadStripe` | Stripe Elements | if stripe | if stripe | req |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | **Server** | `payments/stripe.ts`, `/api/webhooks/stripe` | PaymentIntents/refunds; signature verification | if stripe | if stripe | req |
| `ASK_MODE`, `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL`, `ASK_TIMEOUT_MS` | **Server** | `lib/ask/*` | model vs rules mode | opt | req (key if `model`) | req |
| `QR_SIGNING_KID`, `QR_SIGNING_PRIVATE_KEY_B64` | **Server** | `lib/tokens/sign.ts` (node runtime) | EdDSA private key; never logged | req | req | req (separate keys per env) |
| `QR_PUBLIC_KEYS_JSON` | Server (published at JWKS) | `lib/tokens/verify.ts`, `/api/jwks` | verification keys by `kid`; rotation (+24 h overlap, BP L643) | req | req | req |
| `QR_TOKEN_TTL_SECONDS`, `QR_REFRESH_SECONDS` | Server (refresh also rendered to UI) | token mint, wallet | 60 s / 45 s [BP] | req | req | req |
| `HOLD_SECONDS_CHECKOUT`, `HOLD_SECONDS_CREW`, `CREW_EXTEND_SECONDS`, `PAYMENT_PROTECT_SECONDS`, `DEMO_HOLD_SECONDS` | Server | passed as parameters into SQL functions | R-05 | req | req | `DEMO_HOLD_SECONDS` **forbidden** |
| `MOCK_DELAY_MS` | Server | `lib/payments/mock.ts` | visible "confirming" state in mock mode | opt | opt | **forbidden** (mock is rejected in production) |
| `DEMO_DOOR_ALWAYS_OPEN`, `DOOR_ENTRY_WINDOW_BEFORE_MINUTES` | Server | `check_in` parameter, Door chip | R-31 | opt | opt | **forbidden = true** |
| `CRON_SECRET` | **Server** | `/api/internal/*` bearer check | prevents public job triggering | req | req | req |
| `REFUND_MAX_ATTEMPTS` | Server | refund retry job | BP: up to 10 | opt | opt | opt |
| `SEED_DEMO_PASSWORD`, `SEED_RANDOM_SEED` | **Script** | seed | demo credentials | opt | opt | **forbidden** |
| `FEATURE_*` | Server → UI via context | nav, routes (`notFound()` when off) | R-16 | opt | opt | opt |

### 13.3 Validation and exposure rules

1. `src/lib/config/env.ts` parses `process.env` with a Zod schema at module load (server only), failing fast with the list of missing keys; cross-field rules: `PAYMENT_PROVIDER=stripe` ⇒ Stripe keys required; `ASK_MODE=model` ⇒ Anthropic key required; `APP_ENV=production` ⇒ `PAYMENT_PROVIDER=stripe`, `DEMO_*` unset, `SEED_*` unset, `DEMO_DOOR_ALWAYS_OPEN≠true`.
2. `src/lib/config/public-config.ts` builds a **whitelisted** object (`paymentMode`, `askMode`, `demoHoldSeconds`, `doorAlwaysOpen`, `qrRefreshSeconds`, `features`, `appEnv`, `supabaseUrl`, `supabaseAnonKey`, `stripePublishableKey`) in the root server layout and hands it to a `<ConfigProvider>`. No other `process.env` read exists in client code.
3. CI/`check:env` greps built output for `service_role`, `sk_test`, `whsec_`, `QR_SIGNING`, `ANTHROPIC` strings (`scripts/check-bundle.ts`, run at P7) — fails if found in `.next/static`.

## 14. Repository structure

```
tessera/
├─ .env.example  .env.local(ignored)  .gitattributes  .gitignore  .prettierrc
├─ eslint.config.mjs  next.config.ts  tsconfig.json  components.json
├─ vitest.config.ts  playwright.config.ts  vercel.json  package.json
├─ proxy.ts                         # (middleware.ts on Next 15) session refresh + coarse area gate
├─ public/                          # logo SVG (tile mark), favicon, covers/ (optional photos)
├─ supabase/
│  ├─ config.toml
│  └─ migrations/                   # 0001_… to 0016_… (§17)
├─ scripts/
│  ├─ gen-qr-keys.ts  check-env.ts  check-bundle.ts  demo-tokens.ts  jobs-tick.ts
│  └─ seed/  index.ts  reset.ts  assertions.ts  world.ts  dates.ts  prng.ts  users.ts  history.ts  checkins.ts  demo-queries.ts
├─ tests/
│  ├─ helpers/  db.ts(pg pool, reset, fixtures)  auth.ts  factories.ts  tokens.ts  clock.ts
│  ├─ unit/  pricing.test.ts  tokens.test.ts  state-machines.test.ts  publish.test.ts  ask-rules.test.ts  ask-validate.test.ts  csv.test.ts  dates.test.ts
│  ├─ integration/  inventory.test.ts  orders-webhooks.test.ts  late-payment.test.ts  crew.test.ts  door.test.ts  rls.test.ts  refunds.test.ts  seed.test.ts  security-grants.test.ts
│  └─ e2e/  scenario-1-attendee.spec.ts  scenario-2-organizer.spec.ts  scenario-3-door.spec.ts  forms.spec.ts  a11y.spec.ts  responsive.spec.ts
└─ src/
   ├─ app/
   │  ├─ layout.tsx  globals.css  not-found.tsx  error.tsx  loading.tsx
   │  ├─ (public)/  layout.tsx  page.tsx(/)  explore/  ask/  events/[slug]/page.tsx  plans/[id]/  login/  register/
   │  ├─ (account)/ layout.tsx  account/page.tsx  account/tickets/  account/tickets/[id]/  account/orders/[id]/  events/[slug]/checkout/
   │  ├─ (studio)/  layout.tsx  studio/page.tsx  studio/events/page.tsx  studio/events/new/  studio/events/[id]/
   │  ├─ (door)/    layout.tsx  door/[eventId]/
   │  ├─ (admin)/   (empty placeholder folder; NO route — Future)
   │  └─ api/  (see section 21 for the full handler list)
   ├─ components/
   │  ├─ ui/          # shadcn primitives (restyled)
   │  └─ shared/      # Logo, Icon, StatusBadge, DemoChip, ConfigProvider, Money, Countdown, EmptyState, ErrorBanner, SkeletonCard, CoverImage
   ├─ features/        # each: components/, hooks/, actions.ts (server actions only for auth), index.ts
   │  ├─ discovery/  ├─ event/  ├─ checkout/  ├─ wallet/  ├─ door/  ├─ crew/  ├─ ask/  ├─ studio/  └─ auth/
   ├─ lib/
   │  ├─ config/      env.ts  public-config.ts  constants.ts
   │  ├─ supabase/    browser.ts  server.ts  admin.ts  proxy-session.ts  database.types.ts
   │  ├─ auth/        session.ts  memberships.ts  redirect.ts  safe-next.ts
   │  ├─ api/         handler.ts  errors.ts  respond.ts  idempotency.ts  rate-limit.ts  origin.ts  request-id.ts
   │  ├─ db/          rpc.ts  pg-errors.ts  availability.ts  events.ts  orders.ts  plans.ts  tickets.ts  door.ts  studio.ts
   │  ├─ payments/    provider.ts  stripe.ts  mock.ts  index.ts  events.ts  refunds.ts
   │  ├─ tokens/      keys.ts  sign.ts  verify.ts  jwks.ts  claims.ts
   │  ├─ ask/         schema.ts  vocab.ts  prompt.ts  model.ts  rules.ts  dates.ts  search.ts  rank.ts  reasons.ts  index.ts
   │  ├─ domain/      pricing.ts  state-machines.ts  dates.ts  ticket-code.ts  publish-checklist.ts  pace.ts  csv.ts  slug.ts  cover-fallback.ts  names.ts
   │  └─ schemas/     common.ts  events-query.ts  holds.ts  orders.ts  plans.ts  tickets.ts  checkin.ts  studio-event.ts  studio-tier.ts  ask.ts  auth.ts
   └─ styles/ (only if tokens are split from globals.css; otherwise unused)
```

### 14.1 Responsibility of each directory

| Directory | Responsibility | Must never |
|---|---|---|
| `src/app/**/page.tsx` | Server components: auth check, data fetch via `lib/db/*`, compose feature components | contain business rules or SQL |
| `src/app/api/**/route.ts` | The **only** place HTTP mutations live. Each file: `export const runtime="nodejs"; export const dynamic="force-dynamic"`, wrapped by `handler()` | call Stripe/Anthropic outside `lib/payments`/`lib/ask` |
| `src/features/*` | UI + client hooks per feature; may import `lib/schemas` and types, `components/*` | import `lib/supabase/admin`, `lib/tokens/sign`, `lib/payments/stripe`, `lib/ask/model` (ESLint-enforced) |
| `src/components/ui` | shadcn primitives only; no domain knowledge | |
| `src/components/shared` | cross-feature presentational components named in the BP inventory | fetch data |
| `src/lib/supabase` | **three** clients: `browser.ts` (anon, storage upload + session-expiry only), `server.ts` (anon + cookies, **RLS-scoped user client**), `admin.ts` (`import "server-only"`, service role) | export the admin client from an index barrel |
| `src/lib/auth` | `getSessionUser()`, `requireUser()`, `requireOrgRole(orgId, roles)`, `requireEventStaff(eventId, roles)`, post-login destination, open-redirect-safe `next` | trust any client field for identity or role |
| `src/lib/api` | `handler()` wrapper: request id, Origin check for non-GET, JSON-only content-type, Zod parse, rate limit hook, error → `{error:{code,message,fields?}}` mapping | |
| `src/lib/db` | Thin typed wrappers over `supabase.rpc()` / selects; maps Postgres error codes (`TSR01…` custom `ERRCODE`s) to `ApiError`s | contain SQL strings for business logic |
| `src/lib/payments` | `PaymentProvider` interface + Stripe + Mock; event normalisation to `NormalizedPaymentEvent` | know about HTTP |
| `src/lib/tokens` | Key loading, sign, verify, JWKS; **Node-only** | run on edge/client |
| `src/lib/ask` | Pipeline (§33) | invent catalog facts |
| `src/lib/domain` | **Pure, side-effect-free** TypeScript used by unit tests (pricing, state tables, publish checklist, dates, CSV, pace) — mirrored/validated against SQL by tests | import Supabase |
| `src/lib/schemas` | Zod schemas shared by handlers and client forms | |
| `supabase/migrations` | Source of truth for schema, RLS, functions | be edited after application (add a new file instead) |
| `scripts/seed` | Deterministic world builder using the **same SQL functions** as the app | write rows that bypass state machines |
| `tests/*` | Per layer; integration tests talk to local Postgres through `pg` and to PostgREST where RLS matters | |

### 14.2 Critical files and what each must implement

| File | Must implement |
|---|---|
| `proxy.ts` | Refresh Supabase session cookies (`@supabase/ssr` pattern); for `/account/*`, `/studio/*`, `/door/*`, `/events/*/checkout` without a session → redirect `/login?next=<path>`; **no role logic beyond "has session"** (R-02; membership checks live in layouts/handlers); matcher excludes `_next/static`, images, `/api/webhooks/*`, `/api/internal/*` |
| `lib/config/env.ts` | Zod env schema + cross-field production guard (§13.3); exported `env` object; `import "server-only"` |
| `lib/supabase/admin.ts` | `createAdminClient()` using the service key with `auth: { persistSession:false, autoRefreshToken:false }`; one cached instance per process |
| `lib/api/handler.ts` | `handler({ method, auth: "public"\|"user"\|"staff"\|"cron"\|"stripe", schema, rateLimit, run })` returning a Next `Response`; sets `x-request-id`; logs one JSON line per request (id, route, status, ms, user id) |
| `lib/api/errors.ts` | `ApiError(code, status, message, fields?)`; catalogue of codes (§21.2) |
| `lib/db/pg-errors.ts` | Map `SQLSTATE`/message prefix from SQL `RAISE EXCEPTION USING ERRCODE = 'TS409'` etc. → `ApiError` |
| `lib/domain/pricing.ts` | `feeCents(priceCents)`, `lineTotals(items, promo?)` — integer math, half-up (T11) |
| `lib/domain/state-machines.ts` | Transition tables for order, payment, ticket, seat, plan, refund; `assertTransition(machine, from, to)` used by unit tests that also introspect SQL (T12) |
| `lib/tokens/sign.ts` | `mintTicketToken({ticketId,eventId,ver}) → {token, expiresAt, serverTime}` using `new SignJWT(...).setProtectedHeader({alg:"EdDSA",kid,typ:"JWT"})` |
| `lib/tokens/verify.ts` | `verifyTicketToken(token) → {ok:true,claims}\|{ok:false,reason:"malformed"\|"bad_signature"\|"expired"\|"unknown_kid"}` with `algorithms:["EdDSA"]`, `clockTolerance: 0`, key lookup by `kid` |
| `lib/payments/provider.ts` | Interface (§23.1) |
| `lib/ask/index.ts` | `ask(query, now) → AskResponse`; orchestrates model→validate→(fallback)→SQL→rank→reasons |
| `tests/helpers/db.ts` | pooled `pg` connection, `resetDatabase()` (truncate + minimal fixtures), `withTx`, `runConcurrently(n, fn)` (N distinct connections + barrier) |

### 14.3 Route inventory (files to create)

All routes of BP §8 map 1:1 to folders above. Additional routes introduced by this plan: `/account` (R-14), `/api/orders/[id]/begin-payment`, `/api/orders/[id]/attempts`, `/api/plans/[id]/seats/[seatId]/leave|remove`, `/api/jwks` (+ rewrite `/.well-known/jwks.json`), `/api/studio/events/[id]/venues` is **not** added (venues created through `POST /api/studio/venues`, §21.9), `/api/mock/pay` (mock provider only; returns 404 unless `PAYMENT_PROVIDER=mock`).

## 15. Architecture boundaries

### 15.1 Who does what

| Component | Owns | Does **not** own |
|---|---|---|
| **Client components** | ephemeral UI state, form input, Stripe Elements mounting, countdown rendering, polling (`usePolling`), QR drawing, camera, framer-motion | prices, totals, availability, identity, roles, ticket validity, hold expiry (they *display* server values) |
| **Server components** | auth gate (`requireUser`/membership), reading data through `lib/db/*`, passing serialisable props, SEO metadata | mutation |
| **Server actions** | **only** `login`, `register`, `logout` (cookie setting convenience) | any money, inventory, door, studio mutation (R-20) |
| **Route handlers** | request authentication, Origin/CSRF, Zod validation, rate limits, calling exactly one SQL function (or provider) per mutation, mapping errors | multi-statement business transactions in TypeScript (forbidden: the TS layer never "reads then writes" inventory) |
| **User-scoped Supabase client** | reads under RLS; Studio plain writes (events/tiers/performers) under RLS | calling privileged SQL functions (not granted) |
| **Service-role client** | invoking `SECURITY DEFINER` functions; webhook processing; token minting lookups; cron | being imported anywhere reachable from a client bundle |
| **PostgreSQL functions** | **all** transactional invariants: locks, state transitions, counters, ticket issuance, check-in uniqueness, audit rows | calling external services |
| **RLS** | who can read/write which rows via the user-scoped client; defence in depth for handlers | replacing handler checks (both exist, R-20) |
| **Stripe** | payment truth (PaymentIntent status) via **signed webhook**; refunds | inventory decisions |
| **Anthropic** | turning a sentence into *filters only* | choosing results, prices, availability, reasons |
| **Vercel Cron / pg_cron** | periodic `expire_holds`, `retry_refunds`, `reconcile` triggers | correctness (lazy expiry guarantees correctness without it, R-09) |

### 15.2 Never trust the client (enforced list)

| Client-supplied value | Treatment |
|---|---|
| Prices, fees, discounts, totals | ignored; recomputed in `create_order` from `ticket_types` + promo + fee formula; order stores a snapshot |
| User id, role, org/event membership | read from the verified session and membership tables only; no field in any request body names a role |
| Ticket status, credential version, event id inside a QR | the token is signed; **status and version are re-read in SQL** at check-in |
| Hold id, order id, seat id, plan id, ticket id | always re-checked for ownership/membership inside the SQL function or the handler before use |
| `Idempotency-Key` | scoped per user (`unique(user_id, idempotency_key)`); required for order creation/attempts |
| `next` redirect parameter | accepted only if it is a same-origin relative path starting with `/` and not `//` (`safe-next.ts`) |
| Studio field edits after sales began | `version` + locked-field rules enforced by a trigger (cannot be bypassed via RLS client) |
| Uploaded image | signed upload URL issued by the server with MIME/size constraints; path derived from event id |
| CSV cell content | exported through a formula-injection-safe escaper (`= + - @ \t \r` prefixed with `'`) |
| Door `gate` label | free text ≤ 20 chars, stored only for display/audit; no security meaning |

### 15.3 Request lifecycle contract (every mutating `/api` route)

1. `proxy` (session refresh only) → 2. `handler()`: request id, `assertSameOrigin()` (non-GET; webhook/cron exempt and instead signature/bearer-checked), content-type `application/json`, body ≤ 64 KB → 3. authenticate (`requireUser`/staff/cron/stripe) → 4. authorise (membership/ownership helper) → 5. Zod parse (400 with `fields`) → 6. rate limit → 7. **one** SQL function call (or provider call followed by one SQL function) → 8. serialize response through a response Zod schema (no accidental column leakage) → 9. log line.

Next: **PART III — Database and Backend** (`03-database.md` sections 16–20, then `04-backend.md` sections 21–25).
