# TESSERA — IMPLEMENTATION PLAN
## PART IV-A — Product implementation: F1–F6 (sections 26–31)

> **Template used for every feature** (so nothing is silently skipped): Objective · Stories/personas · Routes · Components · Data (tables/functions) · API · Backend logic · Frontend logic · States (loading / empty / error / success) · Authorization · Edge cases · Acceptance criteria · Tests · Dependencies · Order.
> Shared UI rules (apply to all features; defined once in Part V): skeletons shaped like final content (no spinners > 300 ms except payment); errors inline or banner with retry, never raw codes; no emoji; Lucide icons 1.5 px; all money rendered by `<Money cents/>` (EUR, `Intl.NumberFormat('en-IE')`, e.g., `€29.52`); all dates by `formatEventDate()` in `Europe/Bucharest`; every server timestamp the UI counts against comes with `server_now` and is corrected by a clock offset (`useServerClock`).

---

## 26. F1 — Discovery (M · Cx M · Phase P2)

**Objective.** Let any visitor find a relevant published event in seconds through a feed, collections, search and filters; category-agnostic (BP L195, L43).
**Stories.** *Maya:* "show me what's on this weekend in Bucharest"; *conference delegate:* "filter to conferences"; *parent:* "family-friendly festivals"; *anyone:* "search by artist or title".
**Routes.** `/` (home feed), `/explore`. (Map toggle is S8, hidden — R-16.)

| Item | Specification |
|---|---|
| **Components** | `NavBar`, `BottomTabs`, `FeaturedCard`, `EventCard` (standard/compact/featured), `CollectionRail`, `AskBar` (compact on home, links to `/ask`), `FilterPanel` (+ `FilterSheet` on mobile), `SortSelect`, `EmptyState`, `SkeletonCard`, `CoverImage` |
| **Data** | `events` (published), `ticket_types`, `venues`, `organizations`, `event_performers`/`performers` (search text); function `search_events` (§33.6); `events.is_featured` **[TD, R-33]** |
| **API** | `GET /api/events` (cacheable); home and explore are **server components** calling the same `lib/db/events.ts` function (no extra fetch hop); client load-more uses the API |

**Home feed composition (`/`)** — server-rendered, `revalidate = 30`:
1. **Hero** — one `FeaturedCard` chosen as the earliest upcoming event with `is_featured = true` (Nocturne); beneath it a compact strip with the other featured events (Carpathian Sessions, Saltwave). Full-bleed on mobile; parallax ≤ 8 px (disabled under reduced motion).
2. **AskBar** sticky on mobile, inline under the hero on desktop; placeholder rotates through the five demo-style sentences; submit → `/ask?q=…`.
3. **Collections** (horizontal rails; each a call to `search_events` with fixed parameters; empty rails are omitted): *This weekend* (`Fri–Sun` of the next weekend, §33.4 rule), *Trending* (`sort=popular`: tickets sold in last 7 days), *Under €30* (cheapest purchasable all-in ≤ 30.00), *Beyond music* (categories `conference|sports|culture`), *Cities* (chips Bucharest / Cluj-Napoca / Sibiu / Brasov… → `/explore?city=`).
4. Footer: "Tessera — a prototype by EPS · Fictional events and data" (R-06).

**Explore (`/explore`)** — URL is the single source of filter state (shareable, back-button-safe):
`?q=&category=&city=&tag=&from=&to=&maxPrice=&family=1&available=1&sort=`.
- `FilterPanel`: date presets (*Any time, Today, This weekend, Next 7 days, This month, Custom range*), category checkboxes (6), city checkboxes (derived from published events), tag chips (top 12 by frequency, derived), price slider (`€0–€300`, 5-euro steps; **"all-in price, cheapest ticket"**), family-friendly switch (`age_min` null or ≤ ? — see below), "Only with tickets available" switch. Applying is **live** (debounced 250 ms) via `router.replace` (no history spam); on mobile the panel is a bottom `Sheet` with an "Apply (N results)" button.
- Result grid: 1 column on phone, 2 on tablet, 3 on desktop (BP L425); active-filter chips above the grid, each removable; result count `aria-live="polite"`.
- Sorting: *Soonest* (default), *Popular*, *Price: low to high* (cheapest purchasable), *Newest* (`published_at`).
- "Load more" (cursor) instead of infinite scroll (keyboard/a11y).

**Event ranking rule (BP L327).** Default sort = `starts_at asc`. **`Popular`** = tickets sold in the last 7 days desc, then `starts_at`. Ask uses its own ranking (§33.5).
**Family-friendly** [TD]: event tag `family-friendly` **or** `age_min = 0`. **Availability** filter: at least one purchasable tier with `available > 0`.
**Price filter** semantic (R-18): *cheapest currently purchasable tier's all-in price ≤ max*; sold-out/off-sale tiers ignored; events with no purchasable tier are excluded when a price filter is active.
**Text search:** `q` against `events.search_text` (title + performer names + tags + city, unaccented, lower-cased); trigram `%` with `similarity ≥ 0.2` **or** `ILIKE`; ranked by similarity then date.

**EventCard fields.** Cover (image or deterministic color-field), category badge, title (Fraunces), date + time, venue + city, **"From €29.52"** (cheapest purchasable) or **"Sold out"** (all tiers sold out) or "Off sale", optional `reason line` (Ask only), `SOLD OUT`/`FEW LEFT` micro-badge (`FEW LEFT` when cheapest purchasable tier has ≤ 10% or ≤ 25 left **[TD]**), image zoom 1.03 on hover (BP L425). Entire card is one link (`/events/[slug]`) with a visible focus ring.

**States.**

| State | Behaviour |
|---|---|
| Loading | Skeleton cards matching the grid; hero skeleton on home |
| Empty (filters) | "No events match. Widen the dates." + button **Clear dates**; if a city filter is active also "Try nearby cities" chips (nearest by a static `NEARBY_CITIES` map [TD]) |
| Empty (catalog) | "Nothing on sale yet." (only in an unseeded database) |
| Error | Banner "We couldn't load events." + **Retry** (no raw error) |
| Success | grid + count |

**Authorization.** Public. **Edge cases.** past events (`ends_at < now`) excluded; `cancelled` excluded from lists (direct URL shows the cancelled page); city folding (`Constanta` ↔ `Constanța`); invalid filter values are dropped, not errored; very long `q` truncated to 80.
**Acceptance.** (1) Home renders hero + ≥ 3 rails in < 2 s on seeded data (BP L848); (2) `/explore?city=Bucharest&category=club&maxPrice=40` returns exactly Nocturne and Concrete Sunrise (Halcyon excluded: cheapest 47.20; Lowlight is Cluj); (3) only published events appear; a draft created in Studio never appears; (4) filters survive reload and back; (5) keyboard-only use of the panel; (6) 390/768/1280 px layouts match §41.
**Tests.** API unit/integration (published-only, AND-combination, price semantic, cursor stability); Playwright part of T16/T17 (filter → URL → results); axe on `/` and `/explore` (T18).
**Depends on:** schema, seed v1 (events/tiers), `search_events`. **Order:** after P1 gate → `search_events` + API → EventCard → Explore → Home rails.

---

## 27. F2 — Event page (M · Cx M · Phase P2)

**Objective.** Convey the event and convert: lineup-first layout, honest availability, full prices, clear policies (BP L161, L196).
**Stories.** *Maya:* see lineup, vibe, what tiers exist and what's left; *delegate:* see agenda and early-bird vs standard; *parent:* see age restriction and refund rules.
**Route.** `/events/[slug]` (server component, `revalidate = 0`, availability fetched live).

| Section | Content / rule |
|---|---|
| **Hero** | Full-bleed cover (image or color-field), category badge, title (Fraunces 48/64), date range, venue + city, organizer name (plain text; link only when `FEATURE_ORG_PAGE`), state chip (**On sale / Sold out / Off sale / Cancelled / Ended**) |
| **Lineup / Agenda** | `event_performers` ordered by `headliner desc, slot_start asc`. For `category in (conference)` or any performer with `slot_start`, render an **agenda timeline** (time · name · role); otherwise a lineup list with headliners larger. Performers use `kind` so speakers/teams read naturally ("Speaker", "Team"). Portraits optional (initials tile fallback) |
| **About** | `summary` (lead) + `description` (markdown-lite: paragraphs/line breaks only; **escaped**, no HTML) |
| **Tickets** | `TicketTierCard` per active tier, sorted by `sort`: name, description, **all-in price** (big) with "incl. €X fee" caption, **"N left"** (live), per-order limit ("Max 8 per order"), states **Sold out** (disabled), **Off sale / Sales start <date>** (disabled), `QuantityStepper` bounded by `min(per_order_max, event max, available)`; selecting a tier lifts the card 2 px and counts the total (BP L452) |
| **Sticky summary bar** (mobile bottom, desktop right rail) | Selected tier, qty, **total all-in**, primary button **Get tickets**, secondary **Buy with friends** (visible when `qty ≥ 2` could be ≥ 2 seats, i.e., available ≥ 2 and event on sale); both show "Prices include fees" |
| **Venue** | name, address, city; "Open in Maps" link (`https://www.openstreetmap.org/?mlat=…` — **plain link, no embed**, S8 is the map feature) |
| **Know before you go** | age restriction (`age_min` → "18+ only" / "All ages"), doors/starts/ends times, **refund policy sentence**: `none` → "No refunds." · `until_7_days_before` → "Refunds available until 7 days before the event." · `until_start` → "Refunds available until the event starts." (and the prototype note "Refund requests are not available in this prototype." only inside the wallet, R-24) |
| **FAQ** | Accordion from `events.faq` (≤ 8); omitted if empty |
| **Organizer** | name + short description (from `organizations`) — "link to organizer" is S2 and hidden otherwise (R-16) |

**Selection and purchase logic (client, `features/event`):**
- State: `{ tierId, qty }` mirrored to the URL (`?tier=…&qty=…`) so login redirects restore it (§22.4).
- **Get tickets:** signed-out → `/login?next=<current URL>`; signed-in → `POST /api/holds` → on success `router.push(/events/<slug>/checkout?hold=<id>)`. A 409 `sold_out` keeps the user on the page, refreshes availability and shows: "Only N left" + similar tiers/events (BP L701: "sold-out message with similar tiers") — *similar tiers* = other available tiers of the same event; *similar events* = up to 3 events of the same category/city from `search_events`.
- **Buy with friends:** opens `CrewPlanDialog` (seats stepper 2–6 limited by availability, plan name optional) → `POST /api/plans` → `router.push(/plans/<id>)`; for signed-out users the same login redirect applies and the dialog reopens.
- If the user already has an active unexpired single-buyer hold for this event, show a banner "You have tickets on hold (mm:ss) — Continue to checkout" (`GET /api/holds/mine?event=` is **not added**; the data comes from a server-component query on the user's own `inventory_holds` through RLS).
- **Availability freshness:** server renders live availability; client revalidates on window focus and every 15 s (`usePolling`), diffing tier availability with a subtle number tween (150–250 ms). A tier that sells out while selected → card becomes disabled, selection cleared, toast "General Admission just sold out".

**States.** Loading (route-level `loading.tsx` skeleton: hero + tier cards) · Cancelled (red banner "This event was cancelled", purchase disabled, refund note) · Ended/Off sale (disabled CTA with reason) · Error 404 (`notFound()` for unknown/draft slugs) · Success (selection bar active).
**Authorization.** Public read; purchase actions require sign-in.
**Edge cases.** per-order limit message before selection ("Max 8 per order", BP L163); sale window not started → countdown "On sale <date time>"; event capacity reached (all tiers `available=0`) → "Event full"; `max` quantity clamps when availability drops; deactivated tier hidden from selection but, if the user holds it, shown on checkout with off-sale message; missing image → deterministic color-field from `hash(title)` (palette of 6 warm tones from the design tokens); very long lineups collapse after 8 with "Show all".
**Acceptance.** (1) `/events/nocturne-warehouse-07` shows Early Bird **Sold out**, General Admission **60 left**, Fast Lane **50 left** with all-in prices 23.28 / 29.52 / 42.00 (BP L851); (2) buying changes counts for everyone; (3) hold by user A reduces B's displayed count within 15 s; (4) cancelled event blocks purchase; (5) Lighthouse mobile performance ≥ 85 (BP L935) — `next/image` for covers, fonts via `next/font`, no client-side data waterfall.
**Tests.** Integration (availability DTO); Playwright (select tier → hold → checkout redirect; sold-out race message); axe + responsive snapshots.
**Depends on:** F1 components, F3 holds, F9 login redirect. **Order:** DTO + page shell → tier card + stepper → sticky bar → hold flow → friends dialog (stub until F7).

---

## 28. F3 — Availability and inventory holds (M · Cx H · Phase P1; UI in P2)

**Objective.** No oversell, no ghost orders; fair, visible reservation (Principle 3, BP L45).
**Stories.** *Two buyers want the last ticket* — exactly one gets it; *a buyer pauses to enter card details* — keeps stock for 10 min; *abandoned checkout* — stock returns.
**Backend (authoritative spec in §18.2–18.3, §19):** `tier_held`, `get_availability`, `reserve_inventory`, `release_hold`, `expire_hold(s)`, `_release_item`, `_refresh_hold_status`, lazy-expiry hooks; effective-hold rule (§19.3); lock order (§19.2); cron/pg_cron (R-09).
**API:** `POST /api/holds`, `DELETE /api/holds/:id`, availability inside `GET /api/events/:slug`.

**Frontend pieces**

| Piece | Behaviour |
|---|---|
| `HoldTimer` | Props `{ expiresAt, serverNow, onExpire, protectedUntil? }`. Computes `offset = serverNow − performance.now-based local`; ticks every 1 s (drift-corrected with `requestAnimationFrame` not needed); shows `mm:ss` in a compact pill; **Warning color under 2:00** (BP L432); at `00:00` calls `onExpire` once, replaces the checkout with the expired state; `role="timer"` with `aria-live="off"` and an announcement at 2:00, 1:00 and 0:10 (`aria-live="polite"`). When `protectedUntil` is in the future after payment started, shows "Payment in progress" instead of expiry |
| `useHold(holdId)` | `{ hold, status }` from the server component's props + `visibilitychange` refresh; no polling needed (expiry time is absolute) |
| Release on leave | "Change tickets" button → `DELETE /api/holds/:id` then back to event page; unload best-effort `fetch(..., { keepalive:true, method:'DELETE' })` — failure is harmless (expiry) |
| Sold-out loser UX | §27 message + similar options |

**Edge cases (matrix BP L699–721):** two users/last ticket (T1) · tier sells out during checkout → existing hold honoured, timer continues · hold expires while paying → protection (F4) · abandoned → cron/lazy · max per order & event capacity · tier deactivated → hold released with message "This ticket type is no longer on sale" · replace hold on re-selection · Crew hold never replaced by single-buyer selection.
**Acceptance.** T1 (50 concurrent on 10) passes at SQL and HTTP level; invariants I-01…I-05 (§52) hold after a 10 s randomized stress run; availability shown equals `total − sold − effective held` (a sweep delay of 5 min changes nothing visible, because clock-expired items don't count).
**Tests.** T1, T12 (hold item edges), lock-order stress (§19.2), per-order limit, window checks, lazy-vs-sweep equivalence (advance `app.now_override`, compare results with and without running `expire_holds`).
**Depends on:** migrations 0003–0007. **Order:** first feature built (P1, H3–H5).

---

## 29. F4 — Checkout and payment, single buyer (M · Cx H · Phase P2)

**Objective.** Convert a hold into a paid order safely, with a visible full price and no ambiguous state (BP L164, L198).
**Stories.** *Maya buys 1 Concrete Sunrise (€16.00)*; *her card fails then succeeds*; *her browser closes after paying*; *payment succeeds after the hold timed out*.
**Routes.** `/events/[slug]/checkout?hold=<id>` (also `?plan&seat` for Crew, §32) · `/account/orders/[id]`.
**Components.** `Stepper` (Review → Pay → Done), `CheckoutSummary`, `HoldTimer`, `PaymentForm` (Stripe `PaymentElement` | `MockCardForm`), `DemoChip` ("Mock payments"), `OrderStatusPanel`, `StatusBadge`, `ErrorBanner`.
**Data/functions/API:** §18.4–18.5, §21.5, §23.

**Page behaviour**
1. **Server component** loads the hold (RLS), verifies it belongs to the user and is single-buyer; computes preview totals from live tier price (display only); if hold missing/expired → expired panel ("This checkout expired. Choose tickets again" → event page, preserving `?tier&qty`); if an order already exists for the hold → redirect to `/account/orders/<id>` (`order_exists_for_hold`).
2. **Step 1 – Review:** event summary, tier × qty, `CheckoutSummary` (ticket price, service fee, **total**), holder name (profile display name, read-only, "Tickets are issued to this name"), HoldTimer, "Change tickets" link. Button **Continue to payment** → `POST /api/orders` (key from `sessionStorage[hold]` or new `crypto.randomUUID()`), server totals replace the preview. Promo field only if `FEATURE_PROMO`.
3. **Step 2 – Pay:** payment form (Stripe or mock) + terms line ("By paying you agree… This is a prototype; no real charge" in test/mock). Pay button label "Pay €16.00" with the **server** total. Sequence in §23.3 (begin-payment → confirm → redirect to the order page).
4. **Order page `/account/orders/[id]`** (BP L361): polls per §21 #7; shows `StatusBadge` + `ui_state` panel; on `paid` shows ticket cards (links to wallet) with a check that **draws in** (BP L416) and "Next step: Open your ticket"; on `payment_failed` shows retry button ("Try another card" → new attempt); on `refund_in_progress` / `late_confirmed` the exact copy of §21 #7; on `expired|abandoned` offers "Choose tickets again". **Tickets appear without a manual refresh** (BP L859) because the poll flips to `paid` and the wallet list revalidates.

**Business rules surfaced in UI:** price locked for the hold (a banner appears only if the tier was deactivated: hold released → expired panel); fee-inclusive totals; **no order exists without a payment attempt** (every `create_order` creates attempt 1); client never submits amounts.
**States.** Loading skeleton (summary shaped); Processing (button disabled, spinner **allowed for payment**, text "Processing…" — BP L413 exception); Confirming (order page); Error inline per field (Stripe messages) and banner for network; Success (check animation + next step).
**Authorization.** Signed-in owner of the hold; order page owner or org member.
**Edge cases (BP L703–721).** Hold expires while paying → `begin_payment` protection (refused if already expired); duplicate submit/refresh → idempotency key reuse returns same order; Back button → state keyed by hold id; session expiry → `ReauthDialog` and retry with the same key; mobile network drop → retry the same request key, show "Connection lost, retrying" (BP L721); browser closed after paying → webhook issues tickets, order page recovers on next visit; payment fails → hold stays, retry until expiry; amount tampering impossible; provider unavailable → 502 banner with retry; free tickets rejected (R-32).
**Acceptance.** Scenario 1 step 6 and the single-buyer variation (Maya, 1 × Concrete Sunrise €16.00) pass with mock; with Stripe test card `4242 4242 4242 4242` once keys are configured; T2/T3/T4/T11 pass; the order page never shows "paid" before the webhook-driven state; 28.00 → 29.52.
**Tests.** T2, T3, T4, T6, T10, T11, T12 (SQL/integration); Playwright: happy path, declined card then success, expired hold, double-click pay; keyboard path through checkout (T17); axe.
**Depends on:** F3, F9 (session), provider layer, webhook. **Order:** `create_order`/`apply_payment_event` (P1) → mock provider + order page → Stripe Elements → declined/retry states.

---

## 30. F5 — Wallet and Living Ticket (M · Cx M · Phase P2)

**Objective.** Proof of purchase and entry credential with a lifecycle (Principle 4); rotating QR with honest claims (§25.6).
**Stories.** *Maya opens her ticket at the door*; *sees it's refunded*; *shows holder name*.
**Routes.** `/account/tickets` (list), `/account/tickets/[id]` (QR), `/account` (profile/environment switcher).
**Components.** `TicketCard`, `StatusBadge`, `QRTicket`, `CountdownRing`, `EmptyState`, tabs (Upcoming | Past).

| Piece | Specification |
|---|---|
| **List** | Server component: `GET /api/tickets` logic via RLS. Tabs *Upcoming* (event `ends_at ≥ now`, any status) and *Past*. Each card: cover thumbnail, event, date/time, tier, holder name, `StatusBadge` (**Valid / Used / Refunded / Cancelled**). Refunded/cancelled cards are visibly muted with an explanatory sentence. Empty: "No tickets yet." + **Explore events** |
| **Ticket screen** | Full-screen layout on mobile, centered card on desktop. Contents: event title, date/time, venue, tier, **holder name** (large, for the staff's visual check), **ticket code** in Geist Mono (text fallback, BP L456), status badge, `QRTicket`. Brightness hint: "Turn up your screen brightness" on mobile (text only; no Wake Lock requirement; optional `navigator.wakeLock.request('screen')` with try/catch) |
| **QRTicket** | Props `{ ticketId, status, holderName, code }`. Uses `useTicketToken` (§25.4). Renders `qrcode` **SVG** (error correction M, quiet zone 4, rendered client-side from the token string; a 60-s JWT is ~300 chars — version ≤ 15, fine). Shows `CountdownRing` (time to next refresh, 45 s) + "Valid for N s" micro-bar. Reveal animation: 400 ms unmask (mask wipes left→right, transform/opacity only; instant under reduced motion). States: *loading* (skeleton square), *active*, *refreshing* (ring pulses; the old QR stays until the new one is ready — **no flicker**), *stale* (offline/expired → blurred + "Connect to refresh your code" + text code), *not valid* (Used at HH:MM / Refunded / Cancelled panel, no QR), *error* (banner + retry) |
| **Honest footnote** | Under the QR: "This code refreshes every 45 seconds and helps prevent screenshot reuse. Staff also check your name." (§25.6) |
| **Refund text** | Event refund policy sentence + "Refund requests are not available in this prototype." (R-24). **No transfer button anywhere (R-01)** |
| **Optional offline metadata cache (P7 stretch ≤ 30 min, R-07)** | `localStorage` `tessera.tickets.v1` = list of `{id, code, holder, event title/date, tier, status}` written on successful list load; used **only** to render the ticket card when the network is down, with QR area replaced by "You're offline. Reconnect to show your code." No claim of offline entry |

**API:** `GET /api/tickets`, `GET /api/tickets/:id/token`. **Authorization:** owner (RLS). **Edge cases:** token endpoint 409 for non-valid; 429 handling; tab hidden/visible timers; clock skew irrelevant (server time); ticket for a cancelled event shows banner "Event cancelled — refund in progress"; multiple tickets in one order show a switcher (swipe/arrows) on the ticket screen; very small screens keep QR ≥ 240 px.
**Acceptance.** Scenario 1 step 8: status badge + QR that visibly changes about every 45 s with a countdown; QR content verifies against the public key (test); refunded ticket shows no QR and the status panel; tickets appear after purchase without manual refresh; keyboard/ARIA: QR `role="img"` with `aria-label="Ticket code TSR-…, refreshes in N seconds"`, countdown not announced every second.
**Tests.** Unit (`useTicketToken` timers with fake timers: refresh at 45 s, stale after 60 s, backoff), T8 token verification, Playwright (QR value changes after ~45 s using `app.now_override`-free clock mocking `page.clock`), responsive snapshots, axe.
**Depends on:** F4 (tickets exist), §25. **Order:** token mint/verify (P2 early, unit tests) → list → ticket screen → QRTicket states.

---

## 31. F6 — Tessera Door, online core (M · Cx M · Phase P4)

**Objective.** Fast, unambiguous entry control on the same data, scoped to one event (BP L333). **Online only** — nothing about offline mode is built or shown (R-07).
**Stories.** *Tudor scans guests quickly*; *a guest has no phone battery — lookup by name*; *a lead lets someone in manually with a reason*; *a ticket from another event is scanned*.
**Route.** `/door/[eventId]` (route group `(door)`: **no global chrome**, full-screen).
**Components.** `DoorShell`, `CameraScanner`, `PasteTokenField`, `ScanResult` (5 variants), `OccupancyBar`, `LookupPanel`, `ManualEntryDialog`, `GateInput`, `OfflineBanner`, `DemoChip` ("Entry window disabled").

**Screen layout (portrait, one-handed).** Top: event name + gate chip + `OccupancyBar` ("412 / 1,200" with progress). Middle: camera viewfinder (square, rounded 8) with a **Paste token** toggle beneath (always available; collapsed when the camera is active, expanded when camera unavailable). Bottom: tabs **Scan | Lookup**. The result is an **overlay sheet that fills the screen** (BP L440).

**Scanning logic (`features/door/useScanner`)**
1. Camera: dynamic `import("html5-qrcode")` (client only); request `facingMode: "environment"`; on `NotAllowedError`/no camera/insecure context → show paste field expanded + message "Camera unavailable. Paste the code below." (**camera is the first thing cut**, §57). Decode callback debounces: ignore the same decoded string for 3 s; ignore new scans while a result overlay is open.
2. Submit: `POST /api/checkin { event_id, token, gate }` with `AbortController` (5 s timeout). On network failure show `OfflineBanner` ("Offline — scanning paused. Use lookup when back online.", BP L741) and keep the scanner disabled until the next successful occupancy poll.
3. Result mapping (copy from BP L880–889 and §21 #22):

| `result`/`detail` | Screen | Color / icon | Primary line | Secondary |
|---|---|---|---|---|
| `entered` | Valid | Success green, check | **Valid** | "Maya R. · General Admission · TSR-…"; occupancy +1 animates |
| `duplicate` | Already entered | Danger red, x | **Already entered** | "First scan 20:14:03 at Main" (first-scan time + gate) |
| `invalid` / `expired` | Expired code | Warning amber, clock | **Code expired** | "Ask the guest to refresh their ticket" |
| `invalid` / other | Invalid | Danger red | **Invalid ticket** | none (no data leaked) |
| `refunded` | Refunded | Danger red | **Refunded or cancelled ticket** | "Do not admit" |
| `wrong_event` | Wrong event | Warning amber | **Wrong event** | "This ticket is for a different event" (no holder data) |

   Each variant: full-screen, ≥ 64 px primary text, `aria-live="assertive"` announcement ("Valid, Maya R., General Admission" etc.), **not by color alone** (icon + text), haptic `navigator.vibrate` (valid 80 ms; others 200-80-200) and a short Web Audio beep (valid high, invalid low) behind a mute toggle persisted in `localStorage`. Valid auto-dismisses after 2.5 s; every other result needs a tap (prevents accidental missed rejections) **[TD]**; dismissal re-arms the scanner.
4. **Occupancy:** `GET /api/door/:eventId/occupancy` every 5 s and after each result; bar turns Warning ≥ 95 % of capacity.
5. **Lookup tab:** debounced (300 ms) `GET …/lookup?q=` (min 2 chars); list items show holder (`Luca P.`), tier, short code, status chip and **entered time if already in**. Tapping a valid ticket shows detail; **Manual entry** button appears **only for `lead` role** (UI hides; server enforces): opens `ManualEntryDialog` requiring a **reason** (≥ 3 chars; quick picks "Phone not working", "Screenshot at limit", "Other") → `POST /api/checkin/manual` → same result screens (`entered` or `duplicate`). Scanner-role staff see lookup results as read-only.
6. **Entry window:** server decides (R-31); on `outside_entry_window/event_not_open` show "Event not open for entry" (invalid variant with that text). With `DEMO_DOOR_ALWAYS_OPEN=true` a persistent chip "Demo: entry window check disabled".

**Authorization.** `(door)/layout`/page: `requireEventStaff(eventId, any)` else `notFound()`; every API call re-checks. Staff cannot reach `/studio` unless they also have an organization membership.
**Edge cases.** Scanner A on event B URL → 404; token from event B scanned at event A → `wrong_event` row recorded; scanning the same QR from two devices at once → exactly one `entered` (T7); camera decodes garbage → `invalid / malformed` (rate-limited, 120/min); expired token → `invalid/expired` row stored (audit of attempts); empty lookup → hint text; manual entry on already-entered ticket → duplicate screen; tab backgrounded → camera paused, resumed on visible; very slow network → request pending spinner overlay **[allowed: operational]** with 5 s timeout.
**Acceptance.** Scenario 3 steps 1–8 (BP L880–889): Tudor logs in → redirected to `/door/<nocturneId>`; Maya's token → green "Maya R., General Admission", occupancy 1; same ticket → red with first-scan time/gate; 70-second-old token → "Code expired"; refunded ticket token → "Refunded or cancelled ticket"; Luca found by name without any list download; manual entry demands a reason, writes `check_ins(method=manual)` and an `audit_log` row; occupancy equals the count of `entered` rows; lookup returns only minimal fields; scan of another event's ticket → "Wrong event". Result readable in < 1 s from scan to screen on a seeded local DB (BP L145).
**Tests.** T7 (SQL concurrency), T8 (unit + HTTP), T9 (door scope), Playwright scenario 3 with **pasted tokens from `npm run demo:tokens`** (camera not testable in CI), manual role check (scanner vs lead), axe, 390 px snapshot.
**Depends on:** F5 (token mint), F9, seed (Maya valid ticket, Luca valid, refunded ticket). **Order:** `check_in` + lookup SQL (P1/P4 start) → API → ScanResult + paste flow → lookup → manual → camera last.

Next: **`05b-features-pillars.md`** — sections 32–34 (F7 Crew Plans, F8 Ask Tessera, F9 Authentication & permissions).
