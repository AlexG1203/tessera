# TESSERA — IMPLEMENTATION PLAN
## PART VI-A — Seed data, demo accounts and reset (sections 45–47)

> The seed is the demo's ground truth. **Principle (BP L784–788):** one deterministic TypeScript script writes the world **through the same SQL functions the app uses** (`reserve_inventory`, `create_order`, `apply_payment_event`, `request_refund`, `check_in`), so the data cannot violate the rules the app enforces. Nothing is randomly generated in a way that can change a demo-visible number.
> Arithmetic in this section was verified by script during planning: 16 events, 26 tiers, **5,940 tickets sold**, every tier quantity sum equals its event capacity, every all-in price equals `face × 1.04 + 0.40`, all 21 blueprint weekdays are correct.

---

## 45. Seed data

### 45.1 Architecture (`scripts/seed/`)

| File | Responsibility |
|---|---|
| `index.ts` | Orchestrator: guard → shift → users → catalog → history → check-ins → refunds → demo tickets → assertions → write `demo-queries.generated.json`. Prints a timing table; exit code ≠ 0 on any failure |
| `reset.ts` | Guard → `select demo_reset()` → `index.ts` (§47) |
| `world.ts` | **Pure data** (no I/O): organizations, venues, performers, events, tiers, FAQs, sell-through targets, flagship flags — the single place where BP §12 numbers live |
| `dates.ts` | Shift logic (R-10, R-34): `computeShiftWeeks(now)`, `at(local 'YYYY-MM-DD HH:mm')` → UTC `Date` using `@date-fns/tz` Europe/Bucharest (**DST-safe: build from local wall time**, never add 3 600 000 ms) |
| `prng.ts` | `mulberry32(seed)` + helpers (`pick`, `int`, `weighted`, `shuffle`) seeded from `SEED_RANDOM_SEED=20261130` |
| `users.ts` | Auth users via the admin API, profiles, memberships, staff, 150 synthetic attendees |
| `history.ts` | Historic orders generation through SQL functions (§45.5) |
| `checkins.ts` | Check-ins for the two completed events and the demo-specific tickets |
| `assertions.ts` | All seed assertions (§45.7); also runnable alone (`npm run seed:assert`) |
| `demo-queries.ts` | The five Ask queries with expected results (BP L822–828), re-worded when the shift ≠ 0 |
| `assets/` | optional covers (`events/<slug>.jpg`) and portraits; absent ⇒ procedural fallback |

**Guards (first lines of `index.ts` and `reset.ts`):** refuse unless `APP_ENV ∈ {local, demo}` **and** `select app_env()` ≠ `production` **and** `SUPABASE_DB_URL` does not match a configurable production host deny-list (`SEED_DENY_HOSTS`); refuse `seed` (non-reset) if `events` is not empty (prevents double seeding). **Passwords** come from `SEED_DEMO_PASSWORD` (default `Demo!2026`, BP L832) and are applied only through `auth.admin.createUser`; the platform admin gets `crypto.randomBytes(32)` and the value is discarded.

**Execution order (BP L787):** (0) guards → (1) auth users → (2) profiles *(trigger)* → (3) organizations + memberships → (4) venues → (5) performers → (6) events + `event_performers` + tiers (**drafted as `published` through direct inserts under the service role with `app.publishing='on'`**) → (7) promo codes (empty unless `FEATURE_PROMO`; BP seeds `STAGE10` with Stage Left — create it, data only, **S1 logic unused unless flagged**) → (8) staff assignment → (9) historic orders by event (velocity curve) → (10) demo-specific tickets (Maya, Luca, refunded) → (11) check-ins for completed events → (12) refunds (12 + 9 + 1) → (13) event capacity/`is_featured`/images → (14) assertions → (15) generated query file.

**Time control.** Historic activity is written with `app.now_override` set per order (`set_config('app.now_override', ts, true)` in a transaction) so `created_at`, `paid_at`, `issued_at` and `expires_at` carry realistic historic timestamps. `app_env()` must be `local|demo` for the override to apply (§18.1). `apply_payment_event` runs with provider `'mock'` and event ids `seed_<orderId>` (idempotent). After seeding, the override is cleared.

### 45.2 Catalog (single source = BP L797–814; face price derived and stored)

`ticket_types.price_cents` stores **face** price; all-in = `face + fee_cents(face)` (§23.6). **Face prices (EUR):** all-in → face: 12.88→12 · 14.96→14 · 16.00→15 · 19.12→18 · 23.28→22 · 26.40→25 · 29.52→28 · 31.60→30 · 36.80→35 · 39.92→38 · 42.00→40 · 47.20→45 · 57.60→55 · 78.40→75 · 88.80→85 · 94.00→90 · 125.20→120 · 187.60→180 · 270.80→260.

| # | Event (slug) | Org | Category · tags | City / venue (venue capacity) | Local start → end (Bucharest) | Cap. | Tiers: **all-in** · sold / quantity | Flags |
|---|---|---|---|---|---|---|---|---|
| 1 | **Nocturne: Warehouse 07** (`nocturne-warehouse-07`) | Nocturne Collective | club · techno, house, electronic | Bucharest / Warehouse 07 (1,200) | Sat 5 Dec 2026 22:00 → Sun 6 Dec 05:00 (doors 21:00) | 1,200 | Early Bird 23.28 · 200/200 (sold out) · GA 29.52 · 740/800 · Fast Lane 42.00 · 150/200 | featured · age 18 |
| 2 | Concrete Sunrise (`concrete-sunrise`) | Nocturne Collective | club · house, disco, electronic | Bucharest / Sunrise Yard (600) | Sun 6 Dec 2026 06:00 → 12:00 | 600 | GA 16.00 · 280/600 | age 18 |
| 3 | Halcyon Arena Night (`halcyon-arena-night`) | Halcyon Live | concert · trance, edm, electronic | Bucharest / Halcyon Arena (5,000) | Sat 5 Dec 2026 20:00 → 23:59 | 5,000 | General 47.20 · 300/4,000 · VIP 94.00 · 100/1,000 | age 16 |
| 4 | Lowlight (`lowlight`) | Nocturne Collective | club · techno, electronic | Cluj-Napoca / Lowlight Cellar (450) | Sat 5 Dec 2026 23:00 → Sun 05:00 | 450 | GA 12.88 · 450/450 (sold out) | age 18 |
| 5 | Stage Left Comedy Night (`stage-left-comedy-night`) | Stage & Summit | culture · comedy, stand-up | Cluj-Napoca / **Cluj Cultural Hall (300)** | Sat 9 Jan 2027 20:00 → 22:30 | 280 | General 14.96 · 140/280; promo `STAGE10` (10 %) | age 16 |
| 6 | Mercury Hall Presents: Ana Velis (`mercury-hall-ana-velis`) | Halcyon Live | concert · indie, pop | Bucharest / Mercury Hall (1,500) | Thu 14 Jan 2027 20:00 → 22:30 | 1,500 | General 39.92 · 250/1,500 | |
| 7 | Old Town Jazz Nights (`old-town-jazz-nights`) | Carpathian Arts | culture · jazz, live music | Sibiu / Old Town Cellar (350) | Fri 22 Jan 2027 20:00 → 23:30 | 350 | General 19.12 · 120/350 | |
| 8 | **Carpathian Sessions** (`carpathian-sessions`) | Carpathian Arts | concert · folk, indie, live music | Cluj-Napoca / Sessions Park (2,400) | Sat 20 Feb 2027 18:00 → 23:30 | 2,400 | Standing 36.80 · 300/1,500 · Seated 57.60 · 200/800 · VIP 125.20 · 0/100 | featured |
| 9 | Founders Summit RO (`founders-summit-ro`) | Stage & Summit | conference · business, tech | Bucharest / Summit Hall (800) | Wed 3 Mar 2027 09:00 → 18:00 | 800 | Early Bird 125.20 · 150/200 · Standard 187.60 · 0/600 | |
| 10 | Midnight Run 10K (`midnight-run-10k`) | Stage & Summit | sports · running | Brasov / Brasov Old Town Start (2,000) | Sat 24 Apr 2027 23:00 → Sun 02:00 | 2,000 | Registration 31.60 · 200/2,000 | |
| 11 | Hyperlink Conf (`hyperlink-conf`) | Stage & Summit | conference · tech, software | Timisoara / Hyperlink Campus (500) | Sat 15 May 2027 09:00 → 18:00 | 500 | Student 26.40 · 40/100 · Standard 94.00 · 20/400 | |
| 12 | Folia Open Air (`folia-open-air`) | Carpathian Arts | festival · folk, world, family-friendly | Iasi / Folia Meadow (4,000) | Sat 26 Jun 2027 14:00 → 23:00 | 4,000 | General 42.00 · 120/4,000 | **age 0 (family)** |
| 13 | **Saltwave Festival** (`saltwave-festival`) | Saltwave Productions | festival · pop, electronic, indie | Constanta / Saltwave Beach Grounds (18,000) | Fri 16 Jul 2027 14:00 → Sun 18 Jul 23:59 | 18,000 | 3-Day Pass 125.20 · 300/12,000 · VIP 3-Day 270.80 · 150/1,500 · Saturday Pass 57.60 · 50/4,500 | featured |
| 14 | Tideline (`tideline`) | Saltwave Productions | festival · pop, dance | Mamaia / Tideline Shore (6,000) | Fri 6 Aug 2027 14:00 → Sat 7 Aug 23:59 | 6,000 | 2-Day Pass 88.80 · 150/6,000 | |
| 15 | Autumn Lights (`autumn-lights`) — **completed** | Carpathian Arts | festival · folk, indie | Sibiu / Lights Park (1,200) | Sat 17 Oct 2026 16:00 → 23:30 | 1,200 | General 36.80 · 1,000/1,100 · VIP 78.40 · 80/100 · **12 tickets refunded** · **950 check-ins** | status `completed` |
| 16 | Velvet Basement Vol. 4 (`velvet-basement-vol-4`) — **completed** | Nocturne Collective | club · house, electronic | Cluj-Napoca / Velvet Basement (500) | Sat 14 Nov 2026 22:00 → Sun 04:00 | 500 | General 16.00 · 450/500 · **9 refunded** · **400 check-ins** | status `completed` |

**Venue records:** every event has its own venue row with `capacity ≥ event capacity` (BP L816); #5 and the Studio demo share the **Cluj Cultural Hall** (capacity **300**; Stage Left 280 ≤ 300; the Studio demo's Spring Open Mic uses the same record). Venue lat/lng are approximate city-centre points (not used by prototype features). Venue **names above are [TD]** (BP gives names only where noted); ownership: each venue belongs to its organization (`organization_id`), Cluj Cultural Hall to **Nocturne Collective** so Dani can pick it. **[TD]** Venue *selection* in the wizard lists venues that are **either owned by the user's organization or have `organization_id is null`** (platform-shared venues); the seeded venues of other organizations are not offered, which keeps organizations visually isolated even though `venues` rows are publicly readable (they are needed for event pages). Cluj Cultural Hall is owned by Nocturne Collective **and** used by Stage Left (a Stage & Summit event) — event pages only need to *read* the venue, so this cross-use is harmless; if you prefer strict ownership, make the hall `organization_id = null` (shared) — **default in this plan: null (shared)**, and Dani can still select it.

**Sales windows [TD]:** `sales_start_at = local midnight (reference − 8 weeks)` for events 1–4 and 15–16 (adjusted back for completed events: `starts − 10 weeks`); for later events `sales_start_at = reference − 3 weeks` (Stage Left, Mercury, Old Town), `reference − 5 weeks` (Carpathian, Founders, Midnight Run, Hyperlink, Folia), `reference − 10 weeks` (Saltwave, Tideline); `sales_end_at = starts_at − 1 h` (**satisfies both R-30 rules**). Tier windows null. `max_tickets_per_order = 8` except Lowlight/Velvet 6, Saltwave 10 (`per_order_max` of each tier = event value). **Refund policy:** `until_7_days_before` default; Concrete Sunrise/Lowlight `none`; Folia/Midnight Run `until_start`.

**Performers (~20, `performers`):** Nocturne: *Mira Voss* (artist, techno), *Dacian* (artist, house), *Nadia K.* (artist, electronic); Concrete Sunrise: *Dacian*, *Solenne* (disco); Halcyon: *Astra Kline*, *Tidal Echo* (trance/edm); Lowlight: *Vanta* (techno); Stage Left: *Teodor Lupu*, *Ioana Mares* (comedy; kind `artist`); Mercury: *Ana Velis* (indie, pop); Old Town Jazz: *Pavel Sandu Quartet* (jazz); Carpathian: *Fire & Roots* (folk), *Lumea Veche* (folk, indie); Founders: *Dr. Elena Marin* (speaker), *Cosmin Radu* (speaker); Hyperlink: *Ada Petrescu* (speaker), *The Compiler Collective* (team); Saltwave: *Neon Tide*, *Sol Aurora*, *Kaya Moon*; Tideline: *Kaya Moon*, *Coral Static*; Midnight Run: *Brasov Running Club* (team); Folia: *Fire & Roots*, *Zorile*. (Names fictional; **tags on performers feed search_text**.) Performer rows are shared; `unique(name)` respected (Dacian, Kaya Moon, Fire & Roots appear twice). Spoken `slot_start` for the conference events (agenda) and for Nocturne/Carpathian/Saltwave sets.

**FAQ** (2–4 items per event): doors/age, bag policy, accessibility, refund explanation; written in `world.ts`.

### 45.3 Organizations, users, memberships (BP L832–840; display names [TD, R-21])

| Org | Slug | Description |
|---|---|---|
| Nocturne Collective | `nocturne-collective` | Independent club nights in Romania. |
| Halcyon Live | `halcyon-live` | Arena and hall concerts. |
| Stage & Summit | `stage-and-summit` | Comedy, conferences and sport. |
| Carpathian Arts | `carpathian-arts` | Folk, jazz and festivals across the Carpathians. |
| Saltwave Productions | `saltwave-productions` | Coastal festivals. |

| Identity | Email | Display name | Password | Membership / staff |
|---|---|---|---|---|
| Attendee **Maya** | `maya@demo.tessera.test` | Maya Rusu (door shows **Maya R.**) | `Demo!2026` | none; seeded: 1 valid Nocturne GA ticket + 3 past orders |
| Attendee **Luca** | `luca@demo.tessera.test` | Luca Popa (**Luca P.**) | `Demo!2026` | none; seeded: **1 valid Nocturne GA ticket** (R-28) |
| Studio owner **Dani** | `dani@nocturne.demo.test` | Dani Marin | `Demo!2026` | `organization_members(Nocturne Collective, owner)` |
| Studio manager **Sara** | `sara@nocturne.demo.test` | Sara Ionescu | `Demo!2026` | `(Nocturne Collective, manager)` |
| Studio viewer **Mihai** | `mihai@nocturne.demo.test` | Mihai Stoica | `Demo!2026` | `(Nocturne Collective, viewer)` |
| Door lead **Tudor** | `tudor@nocturne.demo.test` | Tudor Vasile | `Demo!2026` | `event_staff(Nocturne: Warehouse 07, lead)` **only** |
| Platform admin **Ioana** | `ioana@eps.demo.test` | Ioana Pop | none (random, discarded) | `profiles.is_platform_admin = true`, **no membership, no interface** |
| Org B owner (RLS test only) | created by test helpers, **not by the demo seed** | — | — | — |

150 **synthetic attendees** (`attendee001@seed.demo.test` … `attendee150@…`, display names generated from fixed first/last-name lists with the PRNG; password random-discarded; `email_confirm: true`); they own all historic orders. Dani/Sara/Mihai belong to **Nocturne Collective only**; other organizations have **no seeded members** (their events are viewable but no demo login exists for them; **[TD]** to keep the demo's isolation scenarios simple — a second owner per org can be added in tests only).

### 45.4 Per-event seeded outcomes the demo relies on (exact)

| Fact | Value | How the seed guarantees it |
|---|---|---|
| Nocturne tier sold | Early Bird 200/200, GA 740/800, Fast Lane 150/200 (**1,090 / 1,200**) | historic orders sized to hit exact per-tier totals (§45.5) |
| Availability at reference date | Early Bird **sold out**; GA **60 left**; Fast Lane **50 left** | no active holds at seed end; `seed_assertions` |
| Maya's ticket | Nocturne GA **valid, not entered**, `credential_version=1` | created by a real order (`maya`), included in the 740 GA sold |
| Luca's ticket | Nocturne GA **valid** | likewise (R-28), included in the 740 |
| Refunded ticket | Nocturne GA ticket of synthetic attendee **Radu Barbu**, `status='refunded'`, `credential_version=2`, refund `succeeded` reason `requested`, order `refunded`, **still counted in `quantity_sold`** (R-11) | `request_refund` + `record_refund_result` through the SQL functions |
| Nocturne check-ins before the demo | **0 entered** (Scenario 3 step 2 "occupancy shows 0") | none created for Nocturne |
| Autumn Lights | 1,000 General + 80 VIP sold; **12 refunded**; **950 `entered`** (= 88.95 %, "89 % of valid tickets") | 12 tickets refunded (random but PRNG-fixed), 950 entered among the 1,068 valid |
| Velvet Basement | 450 sold; **9 refunded**; **400 `entered`** (= 90.7 %, "91 %") | same method |
| Last-7-day sales (BP L820) | Nocturne **120**, Concrete Sunrise **25**, Stage Left **14**, Old Town Jazz **6**, Founders **10**, Hyperlink **4** | the last 7 days of each event's velocity curve are **forced** to these ticket counts, timestamps placed in `[ref − 5 d, ref − 1 h]` so they stay in the 7-day window for **~48 h after a reset** (R-10); all other events sell 0 in that window except small non-ranking amounts (≤ 3) |
| Event totals | 5,940 tickets (verified) over ≈ 2,760 orders (mean 2.15) | |

### 45.5 Historic orders (generation algorithm, `history.ts`)

For each event with `sold > 0`:
1. **Targets:** per-tier `soldTarget` from §45.2. Subtract the demo-fixed tickets (Maya, Luca, Radu, last-7-day quotas) which are produced first.
2. **Order sizes:** weights `{1:0.30, 2:0.40, 3:0.15, 4:0.15}` (mean 2.15 → ≈ 2,763 orders overall, matching "about 2,800", BP L789); last order per tier is sized to land exactly on target.
3. **Velocity curve (BP L787):** over `[sales_start, reference_now]` define daily weights = `early spike` (first 3 days: ×4) + `steady middle` (×1) + `last-week lift` (final 7 days: ×1.8) **except** where the 7-day quota above overrides; sample order timestamps by inverse-CDF with the PRNG; completed events sell over the 8 weeks **before their own date**; far-future events (3 % sell-through) get timestamps spread over their short window.
4. **Writing:** for each order: `set_config('app.now_override', ts)` → `reserve_inventory(user, tier, qty, 600)` → `create_order(user, 'seed-<n>', hold, 'mock', null, null)` → `apply_payment_event('mock','seed_<orderId>','payment_succeeded', ref, paymentId, total, null)`. Because it uses the real functions, `quantity_sold`, tickets, order totals (**fee included**) and the unique codes are produced by the production code path. **Performance:** ≈ 2,763 orders × 3 calls ≈ 8,300 RPCs → run **in-database through `pg`** (single connection, batched in transactions of 100) rather than over HTTP; budget ≤ 3 minutes (BP: "enough for realistic charts without long seed runs").
5. **Buyers:** pick from the 150 synthetic attendees (weighted so a few repeat), except the demo-fixed tickets.
6. **Revenue sanity:** per-event revenue = Σ paid order totals (assert).

### 45.6 Check-ins and refunds

- **Completed events:** after sales, `set_config('app.now_override', event_start + ε)`; choose `entered` tickets by PRNG without replacement among valid tickets until the target (950 / 400) is reached; call **`check_in(scanner = staff-for-event, …, method 'scan', p_always_open true)`** with synthetic scanner user "Seed Scanner" (an `event_staff` row, removed? — **kept**, role `scanner`; harmless) at gate `Main`/`North`, timestamps spread over doors → +2 h. **Refunds** (12 / 9): chosen from non-entered valid tickets, via `request_refund(reason 'requested')` then `record_refund_result(ok)`.
- **Nocturne refunded ticket** (Radu Barbu) as in §45.4. Total seeded refunds: 12 + 9 + 1 = 22 (`audit_log` has `refund.queued/succeeded` rows).
- The Door demo's "expired token" is **not** a database artifact: it is a token signed with `iat = now − 120 s` by `npm run demo:tokens` (R-29).

### 45.7 Seed assertions (T15; `assertions.ts`; any failure aborts with a readable diff)

| # | Assertion (BP L788 + plan additions) |
|---|---|
| A1 | per tier: `quantity_sold` = count of tickets in `(valid, used, refunded)` (R-11 form of "non-cancelled") |
| A2 | per tier: `quantity_sold + tier_held(tier) ≤ quantity_total`; `tier_held = 0` at seed end |
| A3 | per event: Σ tier `quantity_total` = `events.capacity` (BP L816 stricter than ≤) and `capacity ≤ venue.capacity` |
| A4 | per order: `total = subtotal + fee − discount`; `subtotal = Σ qty × unit_price`; `fee = Σ qty × unit_fee`; `unit_fee = fee_cents(unit_price)` |
| A5 | per event: revenue = Σ paid-order totals; tickets issued = Σ order item qty for paid orders |
| A6 | `check_ins(result='entered')` per event ≤ tickets in `(valid, used)` and **= tickets with `status='used'`**; never two `entered` for one ticket |
| A7 | exact catalog table (§45.2): tier names, **all-in** prices (`face + fee`), sold, quantity — compared cell by cell to `world.ts` constants **and** to a literal copy of the BP table kept in the test (guards against drift between `world.ts` and the blueprint) |
| A8 | Nocturne availability = {Early Bird 0, GA 60, Fast Lane 50}; Maya and Luca each own 1 valid GA ticket; the refunded ticket exists with `credential_version = 2` and is not `valid`; 0 `entered` rows for Nocturne |
| A9 | last-7-day sold counts per BP L820 (Nocturne 120, Concrete 25, Stage Left 14, Old Town 6, Founders 10, Hyperlink 4) |
| A10 | Autumn Lights: 12 refunded, 950 entered, 1,000 + 80 sold; Velvet: 9 refunded, 400 entered, 450 sold |
| A11 | Studio numbers: Nocturne **1,090 of 1,200 sold**; organization KPIs equal recomputed sums (Nocturne Collective sold = 1,090 + 280 + 450 + 450 = **2,270** tickets across its four events); pace state evaluated at the fixed instant (`reference Monday 12:00 local`) = **`on_pace`, target ≈ 1,096** (§35.2) |
| A12 | **the five Ask queries** (§33.8) run through `ask()` in **rules** mode (and a stub-model mode) and return **exactly** the expected events in the expected order, and none of the "must not appear" events (BP L822–828) |
| A13 | identity: 7 demo identities exist; roles/memberships exactly as §45.3; `is_platform_admin` true only for Ioana; Tudor has exactly one `event_staff` row |
| A14 | schema invariants: RLS enabled on all tables; no table without policies except the intended ones (webhook_events, audit_log, app_settings) |
| A15 | every event slug is unique and URL-safe; every published event has ≥ 1 active tier; every date weekday equals the expected weekday of §45.2 (shifted) |
| A16 | every `tickets.code` matches the format and is unique; every ticket has an `order_item` of a **paid/refunded** order (no ticket without confirmed payment, I-03) |

### 45.8 Shifting dates and keeping demo queries valid (R-10, R-34)

1. `computeShiftWeeks(now)` = whole weeks between `2026-11-30` and the **Monday of the ISO week containing `today + 1 day`** (the same function Ask uses for "this weekend"). **N = 0 for runs from Sun 29 Nov through Sat 5 Dec 2026** (verified: Sun 29 Nov, Mon 30 Nov … Sat 5 Dec all give N = 0; Sun 6 Dec gives N = 1).
2. All event, sales-window and history timestamps are `reference-based + N weeks` (local wall time preserved across DST).
3. If **N ≠ 0** the seed also rewrites `scripts/seed/demo-queries.generated.json` with sentences matching the shifted calendar (e.g., "in January" → the month of the shifted Stage Left date; "this spring" → the season containing the shifted Midnight Run date) and the assertions use that file. Expected result lists stay identical; **only the phrasing and the interpreted date chips change**. A header in the README warns that these rewritten sentences replace the BP sentences in the demo script.
4. The README demo checklist states: "**Run `npm run seed:reset` within 24 h before any demo.** Between 2 Dec and 5 Dec the Nocturne pace card shows 'Behind' by arithmetic — expected, see §35.2."

---

## 46. Demo accounts (consolidated; BP L830–842)

| Persona | Email | Password | Lands on | Can | Cannot | Used in |
|---|---|---|---|---|---|---|
| Maya | `maya@demo.tessera.test` | `Demo!2026` | `/` | search, hold, pay, wallet, host plans | Studio/Door | Scenario 1, 3 (token source), 2 step 6 |
| Luca | `luca@demo.tessera.test` | `Demo!2026` | `/` | join plan, pay, wallet | Studio/Door | Scenario 1 (second browser), 3 (lookup) |
| Dani | `dani@nocturne.demo.test` | `Demo!2026` | `/studio` | full Studio for Nocturne Collective; export | other orgs' data | Scenario 2 |
| Sara | `sara@nocturne.demo.test` | `Demo!2026` | `/studio` | create/edit/publish/export; not owner-only fields | org description edit | team-access demo |
| Mihai | `mihai@nocturne.demo.test` | `Demo!2026` | `/studio` | **read-only** (views; no export [OQ-A]) | edit/publish/export | Scenario 2 step 8 |
| Tudor | `tudor@nocturne.demo.test` | `Demo!2026` | `/door/<Nocturne id>` | scan, lookup, occupancy, **manual entry** (lead) for Nocturne only | any other event, Studio | Scenario 3 |
| Ioana (admin) | `ioana@eps.demo.test` | none | `/` | nothing special — **no admin UI** | — | BP persona only |

**Safety:** these credentials exist only in `APP_ENV ∈ {local,demo}` databases; the login page's "Demo accounts" panel renders only then; the production env guard (§13.3) and `demo_reset()` refusal (§18.10) protect production; a deployment checklist item verifies `select count(*) from auth.users where email like '%.demo.test'` = 0 in any production project (§58).

---

## 47. Seed reset (`npm run seed:reset`)

```
scripts/seed/reset.ts
 1. load env; guards (APP_ENV, app_env(), host deny-list, explicit --yes flag unless CI)
 2. connect with SUPABASE_DB_URL (pg) — one connection
 3. select demo_reset();                                   -- truncates domain tables + deletes demo auth users (§18.10)
 4. run seed (index.ts) in the same process
 5. run assertions (§45.7); print summary + elapsed + the demo checklist (QR keys loaded? mock/stripe? ASK_MODE? DEMO_HOLD_SECONDS?)
 6. clear stale client state hint: print "Sign out of all demo browsers or use private windows"
```
- **Idempotent by construction:** reset-then-seed always yields the same world (PRNG seeded; date-shift deterministic per day); running `seed:reset` twice in a row produces identical `assertions` output (test **SEED-2**).
- **Duration target:** ≤ 3–4 min total on a local database, ≤ 6 min against cloud Supabase from a laptop (the heavy loop runs through direct Postgres). A `--fast` flag (history × 0.2, assertions adjusted to scaled expectations) is **not provided** — BP numbers must stay exact.
- **Between demos:** (1) `npm run seed:reset`; (2) hard-refresh or sign out in browsers (sessions of deleted users are invalid anyway); (3) verify chips via `/` footer "Demo status" (shows `PAYMENT_PROVIDER`, `ASK_MODE`, hold seconds, door window, seed timestamp); (4) run `npm run demo:tokens` before Scenario 3 (tokens expire in 60 s — generate them **at the moment of use**; for rehearsal the script prints a ready-to-paste block and regenerates on Enter).
- **No manual database modification is needed during any demo** (BP L870, L876): every state the scenarios require is produced by the seed or by the app.
- **What reset deletes:** all `public` domain data, `audit_log` (allowed only inside `demo_reset()`), demo auth users; **keeps** migrations, extensions, `app_settings`, Storage objects (re-uploaded/overwritten by the seed), env/config.
- **Production safety tests:** SEED-3 (`app_settings.environment='production'` ⇒ `demo_reset()` raises and seed script exits 1), SEED-4 (`APP_ENV=production` ⇒ exits before connecting).

### 47.1 Seed tests

| ID | Test | Layer | Blocking |
|---|---|---|---|
| SEED-1 | **T15:** from an empty DB `npm run seed` completes and all assertions A1–A16 pass | script/integration | P1 (seed v1: A2, A3, A7 subset), P2 (v2), P7 (full) |
| SEED-2 | two consecutive `seed:reset` runs produce identical aggregates (counts, sums, ids not compared) | integration | P7 |
| SEED-3/4 | production guards | integration | P7 |
| SEED-5 | date shift: run `computeShiftWeeks` for 2026-11-29 … 2026-12-07 and assert N ∈ {0,…,0,1,1} exactly as verified in planning; run the seed with `app.now_override` one week later and assert weekdays preserved + generated queries consistent | unit + integration | P7 |
| SEED-6 | the five demo queries pass **after** a shifted seed (using the generated sentences) | integration | P7 |

**Seed versions in the schedule (BP phases):** *seed v1* (P1): users, orgs, venues, events, tiers, performers (no history) — enough for T1/T9/Explore; *seed v2* (P2): historic orders, tickets, Maya/Luca/refunded; *final* (P7): check-ins for completed events, refunds, assertions A1–A16, demo-queries file, reset script.

Next: **`07b-testing.md`** — sections 48–53 (test infrastructure, T1–T18 specifications, invariants, acceptance criteria).
