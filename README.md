# Tessera

A prototype of a next-generation ticketing platform with three faces on one codebase:

- **Tessera** – the attendee app: discover (Explore and **Ask**, plain-language search), buy with a hold and a countdown, **Crew Plans** (buy together, pay your own seat), and the **Living Ticket** (a signed QR that refreshes every 45 s).
- **Tessera Studio** – the organizer: overview, a 7-step event wizard with autosave, a publish checklist, attendees and CSV export, roles (owner, manager, viewer).
- **Tessera Door** – entry staff: scan a ticket with the camera or paste its code, a full-screen result (valid, already entered, expired, refunded, wrong event), lookup and audited manual entry.

Everything in the demo world is fictional. Nothing charges a real card.

The plan lives in `docs/plan/` (decisions in `00-final-decisions.md`), the product blueprint in `docs/blueprint.md`, and a running log of what was built and found in `docs/progress.md`.

## Stack

Next.js 16 (App Router, Cache Components), TypeScript, Tailwind 4, Supabase (Postgres, Auth, RLS), Stripe in test mode plus a built-in **mock payment provider**, Anthropic for Ask (with a rules-based fallback), `jose` Ed25519 for tickets.

## Run it locally

Needs Node 20.12+, Docker Desktop, and the Supabase CLI (`npx supabase`).

```bash
npm install
npx supabase start            # local Postgres, Auth, API (ports 54321/54322)
npm run keys:generate         # writes QR signing keys to .env.local (git-ignored)
# copy the printed API URL and anon/service keys into .env.local (see check:env)
npm run check:env             # tells you what is missing, never prints a secret
npm run seed:reset            # builds the demo world: 5 organizations, 16 events, ~2,800 orders
npm run dev                   # http://localhost:3000
```

Demo accounts all use the password `Demo!2026` and exist only in the local/demo database:

| Who | Email | Sees |
|---|---|---|
| Maya (attendee, Crew Plan host) | `maya@demo.tessera.test` | wallet, checkout |
| Luca (attendee) | `luca@demo.tessera.test` | joins Maya's plan |
| Dani (organizer owner) | `dani@nocturne.demo.test` | Studio |
| Mihai (organizer viewer) | `mihai@nocturne.demo.test` | Studio, read only |
| Tudor (door) | `tudor@nocturne.demo.test` | Door |

`npm run demo:tokens` prints fresh signed ticket codes to paste into the Door (the camera cannot be demonstrated from a script). `docs/demo-script.md` is the five-minute walkthrough.

## Optional features

Seven extra features are built, each behind its own flag in `.env.local` (default off, nothing of them is visible or reachable until switched on; a route behind an off flag answers 404). Ticket transfer was deliberately left out.

| Flag | What it adds |
|---|---|
| `FEATURE_DUPLICATE` | **Duplicate** a live event into a new draft (text, venue, tiers, lineup; never dates, sales or codes) |
| `FEATURE_ORG_PAGE` | Public organizer page `/o/<slug>` with its upcoming events |
| `FEATURE_PROMO` | Promo codes: percent or fixed amount off the ticket price (fees are never discounted), usage limits, a box at checkout, a Studio tab |
| `FEATURE_REFERRAL` | `?ref=<code>` on an event link is remembered and shown as a channel table in Studio |
| `FEATURE_ANALYTICS` | Studio > Analytics: checkout funnel, revenue per ticket type, channels |
| `FEATURE_MAP` | A List / Map switch on Explore (Leaflet and OpenStreetMap). **Also changes the Content-Security-Policy, which is set when the app is built, so set it for `npm run build` as well as for the server.** |
| `FEATURE_CANCEL_EVENT` | Cancel a live event: every paid order is refunded in full, every ticket stops working, an in-flight payment is refunded rather than ticketed |

`bash scripts/check-all.sh` and the browser tests run with all of them on.

## Share it with anyone

Two ways, from fastest to most durable:

- **A permanent link (Vercel + a free Supabase project):** `docs/publicare-vercel.md` (in Romanian), about 15 minutes. The link works with your laptop closed. `npm run predeploy -- --demo` checks the settings first.
- **A temporary link from your laptop (a free tunnel):** below, 3 minutes, no accounts.

### A temporary link in 3 minutes

The app runs on your computer; a free tunnel gives it a public `https` address that anyone can open in a browser. No account, no card, nothing is deployed, and the link stops working when you close the window.

1. `npm run seed:reset` (fresh demo data), and keep Docker and `npx supabase start` running.
2. In a **second** terminal, start the tunnel. Download `cloudflared` from https://github.com/cloudflare/cloudflared/releases (the `windows-amd64.exe` file), then:
   ```
   cloudflared tunnel --url http://localhost:3000
   ```
   It prints an address like `https://random-words.trycloudflare.com`. Copy it.
3. In the **first** terminal, give that address to the share script (it builds and starts the app for that address):
   ```
   powershell -ExecutionPolicy Bypass -File scripts/share.ps1 -PublicUrl https://random-words.trycloudflare.com
   ```
4. Send the link. Demo accounts: see the table above, password `Demo!2026`.

**Why the script and not just `npm run dev`:** every action that changes something (sign in, buy, create a plan) is checked against a list of allowed addresses, so a new public address would show pages but refuse every click (`bad_origin`). The script puts the address in that list and makes the session cookie `Secure`.

**Things to know before you send the link**
- It is your laptop: if it sleeps or the window closes, the link dies. The address changes each time you start the tunnel.
- Everyone who has the link can sign in with the demo accounts and change the demo data. The data is fictional and nothing is charged (payments are simulated), but do not put anything real in it.
- Do not run the integration tests while people are using it: they wipe the database.

## Commands

| Command | What it does |
|---|---|
| `npm run typecheck` / `npm run lint` | static checks |
| `npm run test:unit` | pure logic tests |
| `npm run test:int` | database, RLS, payments, jobs against the local stack |
| `npm run test:e2e` | browser tests (Playwright, desktop project) |
| `npm run check:build-clean` | builds with NO secrets and no `.env.local`, as a hosting service does, and fails if the build needs any (run it before a deploy; `.env.local` is restored afterwards) |
| `npm run check:bundle` | scans the production build for secrets and server-only code |
| `npm run proof` | the three blueprint scenarios as one story each, twice, each pass from a fresh `seed:reset` |
| `npm run jobs:tick` | runs the expiry and webhook-retry jobs once |
| `bash scripts/check-all.sh` | typecheck, lint, unit, integration, build, e2e in one go |

## How money and tickets stay correct

- A hold reserves tickets in the database (`holds`, one lock order everywhere); availability is `total - sold - held`, never a cached number.
- An order is created idempotently and always has a payment attempt. Payment results arrive as **events** (`apply_payment_event`), so a duplicate or out-of-order webhook cannot issue two tickets.
- If a payment arrives after the hold expired, the seat is re-reserved when possible; otherwise it is refunded, with retries and a `needs_manual` state.
- Tickets are signed 60-second tokens; the Door checks the signature and the database state (version, status, event) and records every scan.
- Row-level security is deny-by-default. Privileged functions are SECURITY DEFINER, callable only by the service role, and an allowlist test fails if one is exposed by accident.

## Known limits

Honest list of what this prototype does not do or cannot prove:

- **Stripe** is implemented server side (checkout creation, signed webhook verification, refunds) but was **never run against the real Stripe API**: no keys were available. The browser half of Stripe Elements is not built. The mock provider is the working default and the UI says so.
- **Ask with a live model** was never run for the same reason. The model may only return a strict filter object; the server does all searching, so the rules-based mode gives the same shape of answer. `npm run ask:live` is for when a key exists.
- **Content-Security-Policy** allows `'unsafe-inline'` for scripts. A per-request nonce would force every page to render dynamically and lose the cached, fast event pages. Everything else is locked down (`default-src 'self'`, no framing, no objects, `form-action 'self'`).
- **Optional features that touch the outside world.** The map loads tiles from `tile.openstreetmap.org` (a demo is within their usage policy; a real launch needs its own tile provider). Cancelling an event queues real refunds: with the mock provider they complete instantly, but they have never been sent through the real Stripe API.
- **Promo codes** apply to single-buyer checkout only, not to Crew Plan seats. A use is counted when the payment succeeds, so an abandoned checkout never burns one.
- **Analytics** has no visitor step because page views are not tracked, and leaves Crew Plans out of the funnel (one shared hold is not one checkout).
- **Camera scanning** at the Door works and is tested with a real signed ticket QR played as a fake camera feed, but it has **not been tried on a real phone in a queue**: focus, glare, a cracked screen and low light are untested. It needs https (or localhost) and the camera permission; without them the Door says so and the paste field and lookup still work. It reads with the browser's `BarcodeDetector` when there is one and with jsQR otherwise.
- **Rate limits trust the visitor's address.** Sign-in and Ask are limited per visitor (10 a minute), and "visitor" is the address in `x-forwarded-for`. On Vercel the platform overwrites that header with the real client address, so it cannot be forged there. On a host without a trusted proxy in front, anyone could send their own header and get a fresh allowance every time: do not run the app that way without one. The browser tests rely on exactly this header to be different visitors, each with its own allowance.
- **Soft 404**: a well-formed but unknown event slug renders the not-found page with status 200 (a Cache Components behaviour: the page streams before the lookup finishes) and is marked `noindex`. Malformed slugs get a real 404 from the proxy.
- **Calendar**: the demo queries ("this weekend") assume the seeded calendar, which is anchored to **29 Nov – 5 Dec 2026**; `seed:reset` shifts it by whole weeks if you run it later.
- **Node 20.12**: dependency versions are pinned (vitest 3.2.7, supabase-js 2.105.0, ssr 0.10.0, qrcode-generator 2.0.4) because newer ones need Node 22.
- **Build warnings**: `During prerendering, fetch() rejects…` and `Date.now()` lines come from the Supabase auth client during static prerender. They are harmless and do not change any output.
- **Hosting**: expiry of holds runs every minute through `pg_cron` inside Postgres. Vercel Hobby only allows a daily cron, so the Vercel cron is a once-a-day safety net, not the main clock.
- Seed data and demo passwords are for local and demo databases only. Never seed a production database.

## Security notes

Secrets live only in git-ignored `.env.local` and the hosting environment. The service-role key is used only on the server. `npm run check:bundle` fails the build pipeline if a secret name, a secret value or a server-only marker appears in client output.
