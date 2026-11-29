# Next-Gen Event Ticketing Platform — Product & Technical Blueprint

Nov 29, 2026 · @Alex

## Revision summary

**This revision keeps the structure, visual identity and technology stack, and changes positioning, scope, transactional design and demo data so they agree with each other.** The full revised blueprint is sections 1 to 13 below; the MUST / SHOULD / FUTURE breakdown and the 48-hour plan are in section 13, and the assumptions that still need validation are listed at the end of section 13.

1. **Positioning:** Tessera is an integrated event commerce and experience platform (discovery, ticketing, organizer operations, attendee experience) for any event type. Crew Plans is an optional path, not the identity of every purchase.
2. **Competitive claims:** removed statements that no competitor offers a capability. Differentiation is now a set of hypotheses, separated from verified facts and marked as not exhaustive.
3. **Crew Plans:** exact seat and plan state machines, one hold with one item per seat, one order and payment per seat, partial completion, expiry, failed payment, in-flight protection and late-payment handling.
4. **Living Ticket:** corrected claims (reduces screenshot reuse, does not eliminate fraud) with a fraud table; 60-second signed token, refresh about every 45 seconds, revocation by status and credential version.
5. **Short-lived tokens versus offline validation:** resolved by making Door online-only; offline mode is deferred, with its limits (revocations invisible, duplicate admission across disconnected scanners) and manifest privacy rules written down in section 10.
6. **Ask Tessera:** category-agnostic filters; five demo queries with exact expected results.
7. **Scope:** 24 features reduced to 12 Must (F1 to F12), 8 Should (S1 to S8) with no scheduled hours, 1 Nice; Copilot, admin console, ticket transfer and offline sync moved out. Priorities match across the feature table, scope table and schedule.
8. **Permissions:** global roles replaced by identity plus organization membership, event staff assignment and a service-only platform admin flag.
9. **Transactions:** hold items with partial consumption, extended order and refund states, a `refunds` table with retry and backoff, reconciliation script, corrected API, RLS summary and edge-case matrices.
10. **Organizer capabilities:** public pages, referral tracking, promo codes, duplication, CSV export, cancellation and refunds, team roles are in the vision and prioritized; audience management and affiliate payouts are roadmap.
11. **Mock data and demos:** consistent catalog (cities, dates, genres, prices, availability), the Bucharest weekend query now matches real seeded events, seed volume cut from about 11,000 to about 2,800 orders, dates anchored to a reference date.
12. **Plan:** 38 working hours with a 2-hour buffer, per-phase acceptance tests, explicit cut criteria, and visible chips for anything mocked or simulated.

Preserved without change: the Terracotta, Paper and Ink palette, Fraunces and Geist typography, the split between consumer and organizer interfaces, and the stack (Next.js, Supabase, Stripe test mode).

## 1. Executive product vision

**Tessera is an integrated event commerce and experience platform.** It connects four layers that are usually sold as separate tools: event discovery, ticketing infrastructure, organizer operations, and the attendee's experience before, during and after the event. It is built on the EPS ticketing engine and is open to any organizer and any kind of event: festivals, concerts, club nights, conferences, sports and cultural events.

**Assumptions made (no brief answers were available):** the prototype is web-first (responsive PWA), Stripe test mode is the payment path, fictional data only, one currency (EUR) with VAT-inclusive prices, and EPS stays the company and engine brand ("Tessera, powered by EPS").

### Name and brand direction

*Tessera* is the Roman token of hospitality, a small tablet that proved you belonged. It is also a mosaic tile: many small pieces forming one picture, which maps to a crew of friends and a lineup of acts. Consumer app: **Tessera**. Organizer product: **Tessera Studio**. Door app: **Tessera Door**. Company and infrastructure: **EPS**.

| Item | Decision |
| --- | --- |
| Mission | Give every event organizer, of any size and format, the commerce, operations and audience tools that today only the largest ticketing engines offer. |
| Vision | One platform where events are found, sold, entered and remembered, whoever organizes them. |
| Value proposition (attendee) | Find the right event from a plain sentence, pay alone or with friends, and walk in with a ticket that is hard to misuse. |
| Value proposition (organizer) | Publish in about 10 minutes, sell with transparent fees, run the door, and see sales, channels and audience in one place, without a sales call. |
| Target market | Independent organizers across music, conferences, sports and culture in Europe (the EPS home market). Flagship EPS festivals are the proof points; nothing in the product assumes nightlife. |

### Product principles

1. **Every event type is first-class.** Tiers, capacity, schedules, age rules and policies are generic; search, categories and copy never assume a genre.
2. **Group buying is an option, never a requirement.** The default checkout is one buyer, one payment. Crew Plans is an optional path for people who want to buy together.
3. **Inventory is sacred.** No oversell, no ghost orders, no ambiguous payment state. Everything else can be imperfect.
4. **A ticket is a credential with a lifecycle.** It can be valid, used, refunded or cancelled, and the door always checks the current state.
5. **AI only where it changes an outcome.** Every AI feature takes real catalog data in and returns something the user can act on.
6. **Show the full price first.** Fees are in the number the buyer sees.
7. **Premium by restraint.** Few components, strong typography, real imagery.
8. **Say what is simulated.** Nothing simulated is presented as complete.

### What "next-generation" means here

**Next-generation here means a strong combination executed reliably, not a claim that any single idea is unique.** Four product layers work from one data model, so an event created in Studio is discoverable, purchasable, enterable at the door and measurable without any integration work.

| Layer | What it covers | In the prototype |
| --- | --- | --- |
| Discovery | Browse, filters, natural-language search (Ask Tessera) | Built |
| Ticketing infrastructure | Tiers, holds, checkout, tickets, optional group purchase (Crew Plans) | Built |
| Organizer operations | Studio dashboard, event creation, attendees, door validation | Built (core); channels, promo codes and public pages if time allows |
| Attendee experience | Wallet, QR ticket, event-day access | Built (basic); stateful ticket journey and post-event recap are roadmap |

The four pillars (Crew Plans, Living Ticket, Ask Tessera, Door Mode) are the visible expression of this combination. They are scoped honestly in section 7.

## 2. Positioning and differentiation

**Tessera's opportunity is the combination:** the publishing ease of a self-serve tool, the fan experience of a consumer ticketing app, and the audience and operations tools of an organizer platform, in one open product. Each ingredient already exists somewhere in the market; the bet is that delivering them together and reliably is worth more than any single part.

### Main user problems

| Persona | Problem today | Tessera response |
| --- | --- | --- |
| Attendee (any event type) | Discovery is a catalog filtered by city and date; the question "what is on this weekend that fits me?" has no direct answer. | Ask Tessera: a sentence in, ranked events out, with the reason shown. |
| Attendee buying with friends | Each person buys separately, prices or tiers change while the group decides, and someone ends up chasing money. | Optional Crew Plans: one plan, one shared hold, each person pays their own seat. |
| Attendee at the door | Tickets can be screenshotted, forwarded or sold twice. | A QR credential with a short validity and a server-side status check at entry. |
| Small organizer | Setup is long, and sales offer no signal about whether they are on pace. | Studio: publish in about 10 minutes, with a publish checklist and a sales overview. |
| Growing organizer | Little visibility on which channels sell, and little reuse of what worked last time. | Public organizer page, channel and referral tracking, event duplication, attendee export. |
| Door staff | Ambiguous scan results and slow lookup. | Full-screen result states, duplicate detection, name lookup. |
| EPS | The engine serves a few flagship festivals. | An open platform any organizer can use, with festival-grade transaction rules. |

### Differentiation matrix

| Capability | Role in the strategy | Market status (V = verified in sources reviewed, H = hypothesis) |
| --- | --- | --- |
| Transparent, all-in pricing | Table stakes | V: DICE and Luma show the full price upfront |
| Public organizer pages and follower audience | Table stakes for organizers | V: Shotgun offers organizer pages with followers and newsletters |
| Waiting list or face-value resale | Roadmap (not in prototype) | V: DICE and Shotgun offer versions of it |
| Credential with short validity | Supporting differentiator | V: DICE activates tickets in-app near showtime. H: continuous rotation adds a visible trust signal but does not remove fraud |
| Natural-language discovery with reasons | Supporting differentiator | H: becoming common; value depends on the quality of results and explanations |
| Group purchase with per-person payment | Main differentiator to test | H: not found as a core feature in the sources reviewed; the review was not exhaustive |
| Door product on the same data as ticketing | Operational advantage | V: several platforms offer scanning apps. H: the benefit here is one data model for sales, tickets and entry |
| Event types beyond music | Strategic breadth | V: Luma serves community and professional events; Shotgun and Posh are nightlife and music focused |

### Deliberately not differentiating

Payments, email delivery and basic analytics are commodity. Tessera uses Stripe and standard templates and spends its effort elsewhere.

## 3. Competitive analysis

**Each platform is strong in one or two layers.** In the sources reviewed, none showed all four Tessera layers (discovery, ticketing, organizer operations, attendee experience) together with optional group purchasing, but the review was not exhaustive, so this is a hypothesis and not a verified market gap. The first table lists facts taken from pages read on 29 November 2026; many come from competitor-written comparison pages (Ticket Fairy, Luma, TickPick, Posh), so fee figures are indicative. The second table lists assumptions that were not verified.

| Platform | Does well (verified) | Limitation or open gap | Business model signal |
| --- | --- | --- | --- |
| [DICE](https://www.ticketfairy.com/compare/ticketing/ticket-fairy-vs-dice) | Fee included in the shown price; face-value waiting list with a timed window to claim returned tickets; in-app activation so the QR appears only near showtime; own recommendation engine ([Wikipedia](https://www.wikipedia.org/wiki/DICE_FM)). Joined Fever in June 2025 ([YES Press](https://yespress.io/dice)). | Closed mobile-app ecosystem; the waiting list needs buyers and returns cannot be guaranteed. Discovery is personal but not social. | Fan-first, curated, organizer-gated |
| [Luma](https://help.luma.com/p/creating-a-paid-event) | Free plan with unlimited events and guests; shows the full price upfront; 5% platform fee on paid tickets, 0% on Plus at $59/month billed annually, plus Stripe processing ([TickPick](https://www.tickpick.com/blog/organizer/tickpick-vs-luma)). | Built for community and professional events; no reserved seating or native resale per the comparison pages. | Low-friction SaaS, organizer-led growth |
| [Shotgun](https://pro.shotgun.live/en) | Electronic-music focus with EU strength; newsletters, push, promo codes and organizer pages that grow a follower base ([Shotgun blog](https://pro.shotgun.live/blog/engage-community-with-page)); resale with a 15% seller fee, capped at EUR15 or $30 ([Ticket Fairy comparison](https://www.ticketfairy.com/compare/ticketing/dice-vs-shotgun)). | Scene-specific; per-ticket buyer fee rate not published. | Marketplace plus organizer CRM |
| [Eventbrite](https://www.tickpick.com/blog/organizer/eventbrite-2026-fee-changes) | Largest self-serve base and organic search traffic. Acquired by Bending Spoons in March 2026, with staff cuts reported. | Sources disagree on current fees (3.7% + $1.79 plus 2.9% processing vs a 2% + $0.79 entry plan); generic discovery. | Fee on every ticket plus subscriptions |
| [Partiful](https://help.luma.com/p/luma-vs-partiful) | Playful phone-number RSVP invites; launched paid tickets in June 2026, its first paid product. | Fees unpublished (about 10% + $2 per a Luma-authored comparison); casual-party focus. | Social-first, monetization just beginning |
| [Posh](https://help.luma.com/p/luma-vs-posh) | Nightlife-native social ticketing with promoter networks. | 10% + $0.99 is cited as among the highest in the category. | High take rate, bundled tools |

### Not verified this session (approximate, from general knowledge)

| Platform | Hypothesis, not a sourced fact |
| --- | --- |
| Resident Advisor | Strong editorial and scene credibility; discovery is editorial-led and ticketing is a smaller part of its identity. |
| Fever | Experience-led, algorithmic discovery with large consumer reach; curated experiences more than open self-serve. |
| Ticketmaster | Dominant inventory and venue integrations; sentiment is shaped by dynamic pricing and fee transparency complaints. |
| See Tickets | Established UK/EU box-office and festival tooling; interface feels operational rather than consumer-grade. |

### Cross-industry patterns worth borrowing

- **Spotify:** explain recommendations ("because you saved X"). Tessera shows the reason on every ranked card.
- **Airbnb:** let imagery and a map carry discovery. Tessera uses a large editorial hero plus a map toggle.
- **Uber:** one state machine, visible to everyone. The order and ticket lifecycles are explicit states shown in the UI.
- **Stripe:** checkout that never surprises. Fees, taxes and totals update in place.
- **Linear:** keyboard-first, dense, consistent organizer UI.

### Product opportunities to test (hypotheses)

1. Group purchase where each person pays their own seat inside a shared hold.
2. One data model that links discovery, sales, tickets and entry, so organizers do not stitch tools together.
3. Discovery that answers a plan in a sentence, across all event types, with the reason shown.
4. Organizer tools (pages, channels, referrals, export) that a small organizer can use without a sales call.

**Sources:** pages linked above, read through web search results on 29 November 2026; the pages were not opened individually, so verify before external use.

## 4. Target users and personas

**Four personas, each with one job the platform must do flawlessly.** (Persona details are fictional composites for design purposes.)

|  | Attendee: Maya, 26 | Organizer: Dani, 34 | Door staff: Tudor, 22 | Admin: Ioana, 38 |
| --- | --- | --- | --- | --- |
| Goal | Pick a night for her group of five and get everyone in | Sell out a 1,200-capacity night without a marketing team | Clear the queue fast, without letting anyone in twice | Keep the platform trustworthy and organizers compliant |
| Pain points | Chasing friends for money; prices rising while the group decides; fear of fake tickets | Fragmented tools; no signal on whether sales are on pace; surprise fees | Bad connectivity; ambiguous scan results; shouting names at the door | No oversight of fraud, refunds or organizer quality |
| Expectations | One-tap checkout, a ticket that works offline | Publish in minutes, edit safely after sales begin | A scan result readable in under 1 second | Audit trail for every sensitive action |
| Top tasks | Discover, plan, pay, show ticket, transfer | Create event, set tiers, watch pacing, check refunds | Scan, look up a name, see occupancy | Review organizers, suspend events, inspect orders |
| Motivation | Social status of a good night out | Reputation, repeat audience, cash flow | Doing the job well, finishing on time | Platform integrity |
| Main surfaces | Tessera app, wallet | Tessera Studio | Tessera Door | Admin console |

Secondary attendee archetypes used in copy and tests: a conference delegate choosing between early-bird and standard, a runner registering for a race, and a parent looking for a family-friendly festival. They keep the product from drifting into a nightlife-only design.

## 5. Complete user journeys

**The attendee journey has the most friction between "I want to go" and "I am in".** The Plan stage appears only when the attendee chooses to buy with friends; the default path goes straight from ticket selection to checkout.

### Attendee journey

| Stage | What happens | Friction today | Tessera opportunity |
| --- | --- | --- | --- |
| Discovery | Home feed, Ask Tessera, map, collections | Filters ignore intent ("something not too loud, for a birthday") | Natural-language search with reasons |
| Event details | Hero, lineup, venue, tiers, fees, crew attendance | Facts without a sense of the night | Lineup-first layout, "your crew" strip, honest availability |
| Ticket selection | Choose tier and quantity | Tier surprises, hidden max per order | Live remaining count, per-order limit shown before selection |
| Plan | Start a crew plan, share link | Group chat chaos | Plan page with member status and shared hold timer |
| Checkout | Details, promo code, pay | Fees appear late; session expiry | Fee-inclusive total, 10-minute hold with visible timer, idempotent submit |
| Ticket issuance | Payment confirmed, tickets minted | Email delays | Ticket appears in wallet from the webhook, with a visible "confirming" state until then |
| Wallet | List, ticket detail, transfer | Static screenshots | Living Ticket with rotating code, transfer by link |
| Attendance | Show ticket at the door | Offline failures | Cached ticket and offline-verifiable token |
| Post-event | Memories, rebooking | Silence | "Your crew was here" recap and next-event prompt (roadmap) |

### Organizer journey

| Stage | What happens | Friction today | Tessera opportunity |
| --- | --- | --- | --- |
| Registration | Sign up, verify email | Heavy onboarding | Role chosen at signup; organizer profile in 3 fields |
| Dashboard | Overview of events and sales | Reports without interpretation | Pacing cards with one recommended action |
| Event creation | Wizard in 7 steps | Long forms, lost drafts | Autosaved drafts, AI-assisted description, inline validation |
| Ticket configuration | Tiers, inventory, sale windows | Capacity mistakes | Tier totals checked against venue capacity live |
| Publishing | Go live | Missing fields found late | Checklist gate that names each blocker |
| Monitoring | Sales, conversion, promo use | Numbers without a baseline | Pace vs a forecast curve |
| Attendees | List, search, export | Exports only | Searchable list with order and ticket state |
| Check-in | Door app | Separate vendor | Same platform, live occupancy |
| Post-event | Analytics, payouts | Spreadsheet work | Summary page with funnel and revenue reconciliation |

### Staff and admin journeys (short form)

- **Staff:** sign in with an event-scoped access code, open Door mode, scan or search, resolve a scan result (valid, already used, invalid, refunded, wrong event), watch occupancy, sync.
- **Admin (future, no console in the prototype):** open the console, review flagged orders and organizers, suspend an event or refund an order, review the audit log.

## 6. Feature inventory with priorities

**The prototype commits to 12 must-have features; 8 more are should-have and get no scheduled hours.** The earlier 24-feature scope was cut because it did not fit one developer in 48 hours. Priority key: **M** = must have, **S** = should have (built only with slack, after every earlier phase passes its acceptance tests), **N** = nice to have, **F** = future roadmap. Complexity: L, M, H. The Phase column refers to the schedule in section 13, and this table is the single source for priorities: the scope table and schedule repeat it.

| ID | Feature | Persona | Problem solved and value | Implementation notes | Pri | Cx | Phase |
| --- | --- | --- | --- | --- | --- | --- | --- |
| F1 | Discovery: home feed, collections, search, filters (category, city, date, price) | Attendee | Finding the right event; drives sales | Published events only; trigram search on title and artists; category-agnostic filters | M | M | P2 |
| F2 | Event page | Attendee | Conveys the event and converts | Hero, lineup or agenda, tiers with live availability, venue, age and refund policy, FAQ, link to organizer | M | M | P2 |
| F3 | Availability and inventory holds | Attendee | No oversell, fair checkout | Postgres function with row lock; holds expire; availability counts unexpired holds | M | H | P1 |
| F4 | Checkout and payment (single buyer) | Attendee | Revenue; the default path | Stripe test mode behind a provider interface, with a mock provider; idempotent order creation; webhook confirms | M | H | P2 |
| F5 | Wallet and basic QR ticket | Attendee | Proof of purchase, entry | Signed QR token with short validity, refreshed on demand; ticket states | M | M | P2 |
| F6 | Door Mode, online core | Staff | Entry control | Scan or paste token, validate, duplicate detection, name lookup, occupancy; no offline sync | M | M | P4 |
| F7 | Crew Plans | Attendee | Buying together without chasing money | Shared hold, one order and payment per seat, partial completion rules (section 7) | M | H | P5 |
| F8 | Ask Tessera | Attendee | Answers a plan in a sentence | Model returns validated filters; SQL ranks; rule-based fallback; works across all event categories | M | M | P6 |
| F9 | Authentication, identity and scoped permissions | All | Security and data isolation | Supabase Auth; organization membership and event-staff assignment; RLS | M | M | P0, P1 |
| F10 | Studio overview | Organizer | One place to see sales | KPIs, sales chart, recent orders, simple pace indicator | M | M | P3 |
| F11 | Event wizard, tier management, publish checklist | Organizer | Publish in minutes | 7 steps, draft autosave, shared validation, capacity checks | M | H | P3 |
| F12 | Attendee list and CSV export | Organizer | Operations and data portability | Search, ticket and order state, export | M | L | P3 |
| S1 | Promo codes | Organizer | Conversion tool | Limits, windows, server-side check at order creation | S | M | slack |
| S2 | Public organizer page | Organizer, Attendee | Brand and repeat audience | `/o/[slug]` with upcoming events | S | L | slack |
| S3 | Event duplication | Organizer | Repeat events quickly | Copies draft event and tiers with dates cleared | S | L | slack |
| S4 | Sales channels and referral links | Organizer | Learn which channels sell | `?ref=code` stored on the order; channel breakdown | S | M | slack |
| S5 | Event cancellation and refund workflow | Organizer | Trust and compliance | Cancel event, tickets cancelled, refunds queued through the refund table | S | H | slack |
| S6 | Analytics page | Organizer | Insight | Funnel, revenue per tier, channel split | S | M | slack |
| S7 | Ticket transfer | Attendee | Handles friends dropping out | Transfer link; credential version bump | S | M | slack |
| S8 | Map view | Attendee | Spatial discovery | Leaflet with OpenStreetMap | S | M | slack |
| N1 | Favorites, in-app notifications | Attendee | Convenience | Small tables | N | L | none |

### Organizer capabilities: vision versus prototype

| Organizer need | Product decision | Prototype status |
| --- | --- | --- |
| Public organizer pages | In the vision | S2 |
| Sales channels and referral tracking | In the vision | S4 |
| Promo codes | In the vision | S1 |
| Affiliate mechanisms with payouts | Roadmap (needs payouts and fraud rules) | Future |
| Event duplication | In the vision | S3 |
| Team permissions | Roles owner, manager and viewer exist from day one and are enforced by RLS | Roles in F9; invitation UI is Future |
| Attendee export | In the vision | F12 |
| Event cancellation and refund workflow | In the vision | S5 |
| Organizer audience management (followers, segments, campaigns) | Roadmap (needs consent model and email provider) | Future |

### Roadmap items (not in prototype)

Moved out of the prototype in this revision: Organizer Copilot (pacing recommendations and model narration), offline door synchronization, the admin console, audience management and campaigns, affiliate payouts, Apple and Google Wallet passes, fan-to-fan resale and waiting list, dynamic pricing, seat maps, a friend graph, real email delivery, payouts and reconciliation reports, multi-currency and tax engine, a stateful ticket journey (activation stages) and post-event recaps.

## 7. The strongest innovative concepts

**Four pillars stay, each scoped to what can be made reliable in 48 hours.** Each one states what is built, what is deferred, and its honest limits. Organizer Copilot moved to the future roadmap; the dashboard only shows a plain, deterministic pace indicator.

| Pillar | Built in the prototype | Deferred | Priority |
| --- | --- | --- | --- |
| Crew Plans | Shared hold, one order and payment per seat, partial completion, expiry rules | Host-pays-all mode, all-or-nothing plans, plan-level refunds, extensions beyond one | Must (F7) |
| Living Ticket | Signed QR credential, 60-second validity, refresh on demand, revocation by status and version, server-side check at the door | Device binding, wallet passes, stateful ticket journey | Must, basic (F5) |
| Ask Tessera | Natural-language search over all event categories, validated filters, reasons, rule-based fallback | Personalization from behavior, conversation memory | Must (F8) |
| Door Mode | Online validation, duplicate detection, name lookup, occupancy, full-screen results | Offline mode and synchronization | Must, online core (F6) |

### Crew Plans: exact state machine

A crew plan is a set of **seats** that share one inventory hold but are paid separately. The host is the first seat and is claimed at creation. Every seat has its own hold item, order and payment, so a failed payment affects only that seat.

**Rules**

- **Hold:** one hold with one item per seat, 15 minutes from creation. The host may extend once by 10 minutes while the plan is open; the seats are already held, so an extension needs no availability check.
- **Partial payment is allowed.** The plan is not all-or-nothing: each paid seat gets its ticket immediately. All-or-nothing plans are a roadmap option.
- **Unpaid seats** are released when the hold expires. Paid seats are never taken back.
- **In-flight protection:** a seat whose payment is processing is not released by the expiry job until the payment resolves or 10 minutes pass since it started.
- **Failed payment:** the seat returns to `payment_failed` and can retry until the hold expires.
- **Host cancels the plan:** unpaid seats are released; paid seats keep their tickets, and members can request a refund under the event's refund policy. The plan does not refund anyone automatically.
- **Late payment** (payment succeeds after release) follows the late-payment rule in section 10.

**Seat states**

| From | Trigger | To | Side effects |
| --- | --- | --- | --- |
| `invited` | Member opens the link, signs in and takes a free seat | `claimed` | Seat bound to the user; hold item stays active |
| `invited` or `claimed` | Host removes the member, or the member declines | `removed` or `declined` | Hold item released; seat can be re-offered |
| `claimed` | Member starts payment | `paying` | Order (pending) and payment (requires\_payment) created from this seat's hold item; idempotency key required |
| `paying` | Payment succeeds while hold item is active or protected | `paid` | `confirm_order` consumes only this hold item and issues one ticket to the member |
| `paying` | Payment fails | `payment_failed` | Payment marked failed; hold item stays active |
| `payment_failed` | Member retries | `paying` | New payment attempt on the same order |
| `invited`, `claimed` or `payment_failed` | Hold expires | `released` | Hold item released; availability restored |
| `paying` | Hold expires while payment is in flight | `paying` | Expiry skipped for this seat until resolution or 10 minutes |
| `paying` | Success after the seat was released | `paid` or refund | Re-reserve within one transaction; if no availability, order becomes `refund_required` and a refund is created |

**Plan states**

| From | Trigger | To |
| --- | --- | --- |
| `open` | Every seat is `paid` | `completed` |
| `open` | Hold expired, at least one seat paid and at least one released | `partially_completed` |
| `open` | Hold expired, no seat paid | `expired` |
| `open` | Host cancels | `cancelled` |

```mermaid
stateDiagram-v2
  [*] --> invited
  invited --> claimed: member signs in
  invited --> removed: host removes
  claimed --> paying: starts payment
  paying --> paid: payment succeeds
  paying --> payment_failed: payment fails
  payment_failed --> paying: retry
  invited --> released: hold expires
  claimed --> released: hold expires
  payment_failed --> released: hold expires
  paid --> [*]
  released --> [*]
```

### Living Ticket: corrected claims and credential model

**A rotating QR reduces screenshot reuse; it does not eliminate ticket fraud.** It cannot stop someone showing a live screen to a friend, a stolen unlocked phone, a shared account, or tickets resold outside the platform. The credential is one layer in a set: server-side status check, single-entry rule, holder name visible to staff, revocation on refund or transfer, and an audit trail. Device binding and wallet passes are roadmap items.

| Fraud scenario | Stopped? | Why |
| --- | --- | --- |
| Screenshot used more than 60 seconds later | Yes | Token expired |
| Forged or altered QR | Yes | Signature check fails |
| Second entry with the same ticket | Yes | Unique entry constraint, first scan shown |
| Refunded, cancelled or transferred ticket | Yes (online) | Status and credential version are checked live |
| Live screen shared within the window | No | Staff sees the holder's name as a second check |
| Shared login or stolen unlocked phone | No | Out of scope; device binding is roadmap |
| Resale outside the platform | No | Transfer and resale controls are roadmap |

**Token model.** The server issues a signed JWT (EdDSA, key id in the header) with claims `tid` (ticket id), `eid` (event id), `ver` (the ticket's `credential_version`), `iat` and `exp = iat + 60 s`. The wallet requests a fresh token when the ticket screen is open and about every 45 seconds. Tokens carry server time, so the holder's phone clock is irrelevant online.

**Door check (online).** Verify signature and expiry, then in one database transaction load the ticket and require `status = valid`, `ver = credential_version` and `eid` equal to the scanner's event, then insert the entry row under the unique constraint.

**Revocation.** Refund, cancellation or transfer changes the ticket status or increments `credential_version`. Tokens already issued stay cryptographically valid until they expire, but the live check rejects them immediately.

**Why offline is a different problem.** A 60-second token proves authenticity and recency but not current status, and an offline scanner has no live status. Offline checks therefore need a downloaded manifest (section 10) and a wider time window, which weakens screenshot protection. This is why offline mode is not part of the prototype.

### Ask Tessera: category-agnostic

The user types a sentence; the server sends it, with the list of allowed filter fields, to the model; the model returns JSON; the server validates it against a schema, runs a normal SQL query and ranks the results. Reasons are built only from fields that matched, never from model text.

- **Filter fields:** category (festival, concert, club, conference, sports, culture), free topic or genre tags, city, date range, maximum all-in price, minimum age or family-friendly, availability.
- **Ranking:** number of satisfied constraints, then tickets sold in the last 7 days, then start date.
- **Failure handling:** a 3-second timeout, invalid JSON or a missing key falls back to a rule-based parser for cities, dates and prices. An empty result shows the interpreted filters and suggests the closest widening (nearby city, wider dates).
- **Examples the demo must answer correctly** are listed with expected results in section 12.

### Door Mode: reliable core

Built: scan with the camera where the browser supports it, or paste a token; five full-screen results (valid, already entered with first scan time and gate, invalid, refunded or cancelled, wrong event); occupancy counter; search by name or ticket code; manual entry for lead staff, recorded with a reason. Staff access is scoped to the event they are assigned to.

**Offline mode is deferred.** The honest limits, for when it is built: a manifest must be downloaded first; refunds and transfers after the download are invisible to the scanner; two disconnected scanners can both admit the same ticket and the conflict is found only after synchronization; and the wider time window weakens screenshot protection. Offline is never shown in the demo as working.

## 8. Information architecture, sitemap and routes

**Five environments share one Next.js app and one design language, separated by route groups and role checks.** Attendees never see organizer chrome; organizers and staff reach their tools from a single account switcher.

| Environment | Route group | Audience | Navigation |
| --- | --- | --- | --- |
| Public and discovery | `(public)` | Anyone | Top bar: Explore, Ask, Map, Sign in. Mobile: bottom tabs Explore, Ask, Tickets, Profile. |
| Attendee account | `(account)` | Signed-in attendee | Same shell; Tickets tab opens the wallet. |
| Organizer (Tessera Studio) | `(studio)` | Organizer members | Left sidebar: Overview, Events, Attendees, Orders, Analytics, Promo codes, Team. |
| Door (Tessera Door) | `(door)` | Staff with event access | No chrome; full-screen scanner with a result sheet. |
| Admin | `(admin)` | Platform admins (future roadmap) | Left sidebar: Organizers, Events, Orders, Audit log. |

### Route table

| Route | Page | Main components | Access | Pri |
| --- | --- | --- | --- | --- |
| `/` | Home feed | Hero, collections, EventCard grid, Ask bar | Public | M (F1) |
| `/explore` | Browse with filters | FilterPanel, EventCard grid | Public | M (F1) |
| `/ask` | Ask Tessera | Prompt input, interpreted filters, result list with reasons | Public | M (F8) |
| `/events/[slug]` | Event page | Hero, lineup or agenda, tiers, venue, FAQ, organizer link | Public | M (F2) |
| `/events/[slug]/checkout` | Checkout | Stepper, summary, hold timer, payment form | Signed in | M (F4) |
| `/plans/[id]` | Crew plan | Seat list, pay button, countdown, invite link | Link holder; actions need sign-in | M (F7) |
| `/login`, `/register` | Auth | Form, redirect by membership | Public | M (F9) |
| `/account/tickets` and `/account/tickets/[id]` | Wallet and QR ticket | Ticket list, QRTicket | Owner | M (F5) |
| `/account/orders/[id]` | Order status | Status badge, tickets, "confirming payment" state | Owner | M (F4) |
| `/studio` | Overview | KPI cards, sales chart, pace indicator | Organization member | M (F10) |
| `/studio/events` | Event list | Table with state badges | Organization member | M (F11) |
| `/studio/events/new` | Wizard | Stepper with autosave | Organization member | M (F11) |
| `/studio/events/[id]` | Event manager | Tabs: Overview, Tickets, Attendees, Settings | Organization member | M (F11, F12) |
| `/door/[eventId]` | Scanner | Scanner, name lookup, occupancy, result screen | Staff assigned to the event | M (F6) |
| `/o/[slug]` | Public organizer page | Profile, upcoming events | Public | S (S2) |
| `/studio/analytics` | Analytics | Funnel, revenue by tier, channel split | Organization member | S (S6) |
| `/studio/events/[id]/promo` | Promo codes | Code table | Owner or manager | S (S1) |
| `/transfer/[token]` | Accept transfer | Confirmation card | Signed in | S (S7) |
| `/admin` | Admin console | Tables, audit log | Platform admin | F (future) |
| `/api/*` | Route handlers | See section 10 | Per endpoint | M |

### Navigation model

A signed-in organizer sees an environment switcher in the account menu: Tessera, Studio (per organization), Door (per event with a staff role). Role is decided on the server per request; the UI only hides what the server would refuse. A signed-out user who tries to buy is sent to `/login?next=...` and returned to the same tier selection with the hold re-created.

## 9. UX/UI direction and design system

**The look is warm, editorial and tactile: paper and ink with one terracotta signal color, and event photography doing the emotional work.** This avoids the dark-neon nightlife cliché and the gradient-SaaS look. Consumer Tessera is spacious and image-led; Tessera Studio uses the same tokens at higher density with cooler neutral surfaces so it reads as a serious tool.

### Visual identity

| Item | Direction |
| --- | --- |
| Personality | Confident, warm, a little ceremonial (the ticket as a token). Never shouty. |
| Logo | Wordmark "tessera" in lowercase, with the "e" drawn as a small square tile; the tile alone is the app icon. |
| Imagery | Real-feeling event photography, full-bleed, grain preserved, no stock-style smiling groups. Prototype: fictional events use generated or licensed placeholder images, with a deterministic color-field fallback when an image is missing. |
| Iconography | Lucide, 1.5px stroke, 16 / 20 / 24 sizes. No emoji in the interface. |
| Motion | Short, purposeful, physical (see below). |

### Design tokens

| Token group | Values |
| --- | --- |
| Core colors | Ink `#14110F`, Paper `#F6F2EA`, Sand `#E9E1D2`, Terracotta (primary) `#C23B1F`, Lapis (secondary, links, info) `#2D3DB4` |
| Semantic | Success `#1F7A4D`, Warning `#9A6200`, Danger `#B42318`, Info = Lapis |
| Text | Primary Ink; secondary `#5B544C`; disabled `#9A9288`; on-primary `#FFFFFF` |
| Studio surfaces | Background `#F4F5F7`, panel `#FFFFFF`, border `#E3E5E8` |
| Contrast check | White on Terracotta and Ink on Paper are both above 4.5:1 by my calculation; verify every pair in the browser with a contrast tool before shipping. |
| Typefaces | Display: Fraunces (event titles, big numbers). UI: Geist Sans. Mono: Geist Mono (ticket ids, codes, prices in tables). Loaded with `next/font`. |
| Type scale (px) | 12, 14, 16, 18, 22, 28, 36, 48, 64; line height 1.2 for display, 1.5 for body; weights 400, 500, 600 |
| Spacing | 4px base: 4, 8, 12, 16, 24, 32, 48, 64, 96 |
| Radii | 4 (inputs, chips), 8 (cards, modals), 999 (status pills only) |
| Elevation | Borders first (1px Sand or Studio border); one shadow token for popovers and sheets: `0 8px 24px rgba(20,17,15,0.12)` |
| Grid | 12 columns, 1200px max content, 24px gutters desktop; 4 columns and 16px gutters on mobile |
| Breakpoints | 480 (large phone), 768 (tablet), 1024 (desktop), 1440 (wide) |

### States and patterns

| State | Pattern |
| --- | --- |
| Loading | Skeletons shaped like the final content; no spinners over 300 ms except on payment |
| Empty | One sentence, one action ("No events match. Widen the dates." with a button) |
| Error | Inline next to the field; page-level errors as a banner with retry; never a raw error code |
| Success | Quiet confirmation: a check that draws in, plus the next step |
| Buttons | Primary (Terracotta fill), Secondary (Ink outline), Tertiary (text), Destructive (Danger outline then fill on confirm) |

### Component inventory

| Component | Purpose and variants | Interaction | Responsive behavior |
| --- | --- | --- | --- |
| NavBar / BottomTabs | Global navigation | Active tab marker; hides on scroll down | Bar on desktop, tabs on mobile |
| Sidebar (Studio, Admin) | Section navigation | Collapsible; keyboard shortcut hints | Drawer under 1024 |
| EventCard | Variants: standard, compact, featured; image, title, date, venue, from-price, reason line | Image zoom 1.03 on hover; save toggle | 1 column on phone, 3 on desktop |
| FeaturedCard | Hero for flagship events | Parallax limited to 8px | Full bleed on mobile |
| AskBar | Natural-language input with interpreted-filter chips | Chips removable | Sticky on mobile |
| FilterPanel | Date, city, genre, price | Applies live | Bottom sheet on mobile |
| TicketTierCard | Tier name, price, remaining, limit | Stepper; disabled states for sold out and off-sale | Sticky summary bar on mobile |
| QuantityStepper | Plus and minus with bounds | Long press repeats; announces value | Large touch targets |
| CheckoutSummary | Itemized lines, fees, promo, total | Updates in place | Collapsible on mobile |
| HoldTimer | Countdown tied to the server expiry | Turns Warning under 2 minutes | Compact pill |
| CrewPlanCard | Members, status, link copy | Live updates (polling) | Stacked |
| QRTicket | Rotating QR with countdown ring, holder name, status | Brightness hint; reveal animation | Full screen on mobile |
| StatusBadge | Orders, tickets, events (draft, live, sold out, cancelled) | Static | Same |
| DataTable | Sort, search, row actions | Keyboard navigable | Becomes cards under 768 |
| KpiCard, SalesChart | Numbers with delta; line chart with forecast band (Recharts) | Hover tooltip | Charts scroll horizontally under 480 |
| Stepper | Wizard and checkout progress | Blocks forward on invalid step | Collapses to "Step 3 of 7" |
| Modal, Sheet, Toast, ConfirmDialog | Overlays | Focus trap, Esc closes | Sheets on mobile |
| ScanResult | Full-screen valid, duplicate, invalid, refunded, wrong event | Haptic and sound cues | Always full screen |

### Responsive strategy

- **Discovery on mobile:** one-column feed, horizontal collection rails, Ask bar sticky at top, filters in a bottom sheet.
- **Purchase on mobile:** ticket selection and checkout are separate full screens with a sticky total bar; payment uses the browser's autofill and wallets where Stripe provides them.
- **Wallet:** a tap opens the ticket full screen with maximum QR size and an offline cache.
- **Studio:** designed for desktop first; on tablet the sidebar collapses; on phone it is read-only for monitoring (sales, check-in) and editing stays desktop.
- **Door:** mobile-first, portrait, one-handed; the result sheet fills the screen so it is readable at arm's length.

### Motion principles

Motion explains state change: 150 to 250 ms, ease-out, transforms and opacity only. Used for ticket tier selection (the card lifts 2px and the total counts), checkout progress, the QR reveal (a 400 ms unmask), and dashboard number updates. Not used for decoration. Respect `prefers-reduced-motion` by replacing movement with instant state changes.

### Accessibility targets (WCAG 2.2 AA where feasible)

Visible focus ring (2px Lapis, offset 2); 44px minimum touch targets; all flows keyboard operable; form errors linked with `aria-describedby`; scan results announced through an `aria-live` region and not by color alone; QR has a text fallback (ticket code) for assisted entry.

## 10. Technical architecture

**Recommendation: Next.js (App Router) + TypeScript + Tailwind + shadcn/ui on Vercel, with Supabase for Postgres, Auth and Storage.** One deployable app, one database, transactional logic inside Postgres functions. This is the fastest path to a polished, end-to-end flow that can later be split into services without a rewrite.

### Stack decisions and trade-offs

| Layer | Choice | Why | Rejected alternative |
| --- | --- | --- | --- |
| UI | Next.js, React, TypeScript, Tailwind, shadcn/ui, Framer Motion, Recharts, Lucide | Fast, high visual quality, strong typing | A separate SPA plus API (more moving parts) |
| Backend | Next.js route handlers and server actions | One codebase, shared validation | Standalone Node API (extra deploy) |
| Data | Supabase Postgres with SQL migrations and generated types; no ORM | Row Level Security and Postgres functions are the integrity layer; an ORM adds little in 48 hours | Prisma or Drizzle (reasonable later) |
| Auth | Supabase Auth, role in `profiles.role` plus organization membership | RLS can read the JWT user id directly | Custom auth |
| Storage | Supabase Storage (event images) | Same project, signed uploads | S3 |
| Payments | Stripe PaymentIntents in test mode, behind a `PaymentProvider` interface with a mock implementation | Real state machine and webhooks; the mock keeps the demo reliable offline | Mock only (would hide the hardest bugs) |
| Maps | Leaflet with OpenStreetMap tiles | No API key or billing | Mapbox, Google Maps (keys, cost) |
| AI | Anthropic API from server routes only, with rule-based fallbacks | Structured JSON output; fallback protects the demo | Client-side calls (would leak keys) |
| QR | `qrcode` to render, `BarcodeDetector` or `html5-qrcode` to scan, paste field as fallback | No hardware needed to demo | Native scanner |
| Token signing | Ed25519 via the `jose` library; private key server-only, public key published by key id | The private key stays on the server; the public key can later go to scanners for offline checks (roadmap) | HMAC (requires the secret on every scanner) |
| Deployment | Vercel (app) and Supabase (data); Vercel Cron for hold expiry | Zero-ops | Self-hosting |

### What is real, simulated and mocked

| Capability | Status | Limitation to state in the demo |
| --- | --- | --- |
| Inventory holds, orders, ticket issuance, entry constraint | **Real** (Postgres functions) | None; this is the credibility core |
| Auth, scoped permissions, RLS | **Real** | Email confirmation disabled for demo accounts |
| Payments | **Real in Stripe test mode**, with a **mock provider** switch | Test cards only; no payouts |
| Refunds (only if S5 is built) | **Real in Stripe test mode** or mock provider | No reconciliation reports |
| QR credential | **Real** signed tokens, 60-second validity | Does not stop a live relay of the screen |
| Door validation | **Real**, online only | No offline mode |
| Offline door mode and synchronization | **Not built** (design only, section 7) | Never shown as working |
| Ask Tessera | **Real** model call with validation and a rule-based fallback | Quality depends on the model |
| Pace indicator | **Real** arithmetic on seeded data | Not a forecast and not AI |
| Organizer Copilot | **Not built** | Future roadmap |
| Email, admin console, friend graph, payouts, tax, wallet passes | **Not built** | Future roadmap |

### System architecture

```mermaid
flowchart LR
  subgraph Client["Browser / PWA"]
    UI["Next.js UI\n(Tessera, Studio, Door)"]
  end
  subgraph Vercel["Vercel"]
    RH["Route handlers /\nserver actions"]
    CRON["Cron: expire holds,\nretry refunds"]
  end
  subgraph Supa["Supabase"]
    AUTH["Auth"]
    PG[("Postgres\n+ RLS + functions")]
    ST["Storage"]
  end
  STRIPE["Stripe (test mode)"]
  LLM["Anthropic API"]
  UI --> RH
  UI --> AUTH
  UI --> ST
  RH --> PG
  RH --> STRIPE
  RH --> LLM
  STRIPE -- webhook --> RH
  CRON --> PG
```

### Data flow for the critical path (buying a ticket)

```mermaid
sequenceDiagram
  participant U as Attendee
  participant A as Next.js API
  participant D as Postgres
  participant S as Stripe
  U->>A: POST /api/holds (tier, qty)
  A->>D: reserve_inventory() [row lock on tier]
  D-->>A: hold with one item, expires_at
  U->>A: POST /api/orders (hold, Idempotency-Key)
  A->>D: create_order(): order pending, payment requires_payment
  A->>S: create PaymentIntent (idempotent)
  S-->>U: client secret, user pays
  S->>A: webhook payment_intent.succeeded
  A->>D: insert webhook_events (duplicate means ignore)
  A->>D: confirm_order()
  alt hold item still active or payment-protected
    D-->>D: consume item, sold += qty, issue tickets, order paid
  else hold item already released
    D-->>D: lock tier, re-reserve if stock exists, else order refund_required and refund queued
  end
  U->>A: GET /api/orders/:id (poll)
  A-->>U: confirming, paid, or refund in progress
```

Crew Plan seats use the same path: each seat creates its own order from its own hold item (`POST /api/plans/:id/seats/:seatId/orders`), so one failure never blocks the others.

### Database schema

Twenty-two core tables, plus two optional small ones (`notifications`, `favorites`, both Nice to have). `promo_codes` is Should have. All primary keys are `uuid`, money is integer cents plus a `currency` code, timestamps are `timestamptz`, and every table has `created_at`. **Identity is separate from permissions:** `auth.users` and `profiles` say who someone is; what they may do comes only from `organization_members` (per organization), `event_staff` (per event) and the service-only `is_platform_admin` flag. There is no global "organizer" or "staff" role, so one person can be an attendee, a Studio manager for one organization and a scanner for one event of another. Only fields that matter are listed.

| Table | Key fields | Constraints and indexes |
| --- | --- | --- |
| `profiles` | id (= auth user id), display\_name, city, preferences jsonb, is\_platform\_admin bool default false | one row per auth user; `is_platform_admin` writable only by the service role |
| `organizations` | id, name, slug, description, logo\_url, status (`active`, `suspended`) | unique slug |
| `organization_members` | organization\_id, user\_id, role (`owner`, `manager`, `viewer`) | PK (organization\_id, user\_id) |
| `event_staff` | event\_id, user\_id, role (`scanner`, `lead`) | PK (event\_id, user\_id) |
| `venues` | id, name, city, country, address, lat, lng, capacity | capacity > 0 |
| `performers` | id, name, kind (`artist`, `speaker`, `team`, `other`), tags text\[\], image\_url, bio | unique name; covers artists, speakers and teams so no category is assumed |
| `events` | id, organization\_id, venue\_id, slug, title, summary, description, category (`festival`, `concert`, `club`, `conference`, `sports`, `culture`), tags text\[\], cover\_url, starts\_at, ends\_at, doors\_at, sales\_start\_at, sales\_end\_at, status (`draft`, `published`, `cancelled`, `completed`), capacity, age\_min, max\_tickets\_per\_order, refund\_policy (`none`, `until_7_days_before`, `until_start`), version int, cancelled\_at | unique slug; check ends\_at > starts\_at; check sales\_end\_at <= ends\_at; index (status, starts\_at); GIN on tags; trigram index on title |
| `event_performers` | event\_id, performer\_id, role, slot\_start, headliner bool | PK (event\_id, performer\_id) |
| `ticket_types` | id, event\_id, name, description, price\_cents (face value), currency, quantity\_total, quantity\_sold, per\_order\_max, sale\_start\_at, sale\_end\_at, is\_active, sort | check quantity\_sold between 0 and quantity\_total; check price\_cents >= 0; index (event\_id) |
| `inventory_holds` | id, event\_id, user\_id, crew\_plan\_id nullable, expires\_at, status (`active`, `partially_consumed`, `consumed`, `released`, `expired`) | index on expires\_at; header only, quantities live in items |
| `inventory_hold_items` | id, hold\_id, ticket\_type\_id, crew\_seat\_id nullable, quantity, status (`active`, `consumed`, `released`), protected\_until nullable | partial index on (ticket\_type\_id) where status = 'active'; a single-buyer hold has one item of N tickets, a Crew Plan hold has one item of 1 per seat; consuming one item never touches the others |
| `promo_codes` (Should) | id, event\_id, code, kind (`percent`, `amount`), value, max\_uses, used\_count, valid\_from, valid\_to, is\_active | unique (event\_id, lower(code)); check used\_count <= max\_uses |
| `orders` | id, user\_id, event\_id, status (`pending`, `paid`, `failed`, `expired`, `refund_required`, `refunded`, `partially_refunded`, `cancelled`), subtotal\_cents, fee\_cents, discount\_cents, total\_cents, currency, promo\_code\_id nullable, source text nullable (referral code), hold\_id, crew\_seat\_id nullable, idempotency\_key | unique (user\_id, idempotency\_key); check total = subtotal + fee - discount |
| `order_items` | id, order\_id, ticket\_type\_id, quantity, unit\_price\_cents, unit\_fee\_cents | check quantity > 0 |
| `payments` | id, order\_id, provider (`stripe`, `mock`), provider\_ref, status (`requires_payment`, `processing`, `succeeded`, `failed`, `refunded`), amount\_cents, started\_at | unique (provider, provider\_ref) |
| `refunds` | id, order\_id, payment\_id, amount\_cents, reason (`late_payment_no_stock`, `event_cancelled`, `requested`), status (`queued`, `processing`, `succeeded`, `failed`), attempts int, last\_error, next\_attempt\_at, provider\_ref | index (status, next\_attempt\_at); unique (order\_id, reason) while queued or processing |
| `webhook_events` | provider, event\_id, received\_at, processed\_at | PK (provider, event\_id): makes webhooks idempotent |
| `tickets` | id, order\_item\_id, event\_id, ticket\_type\_id, owner\_id, status (`valid`, `used`, `refunded`, `cancelled`), credential\_version int default 1, attendee\_name, issued\_at | index (owner\_id); index (event\_id, status); the version is bumped by refund, cancellation or (future) transfer |
| `check_ins` | id, ticket\_id, event\_id, scanned\_by, gate, method (`scan`, `manual`), result (`entered`, `duplicate`, `invalid`, `refunded`, `wrong_event`), reason (required for `manual`), scanned\_at | **unique (ticket\_id) where result = 'entered'** |
| `crew_plans` | id, event\_id, host\_id, name, status (`open`, `completed`, `partially_completed`, `expired`, `cancelled`), hold\_id, expires\_at, extended bool | one hold per plan; at most one extension |
| `crew_seats` | id, plan\_id, ticket\_type\_id, user\_id nullable, display\_name nullable, status (`invited`, `claimed`, `paying`, `paid`, `payment_failed`, `released`, `removed`, `declined`), hold\_item\_id, order\_id nullable, paying\_since nullable | index (plan\_id); unique (hold\_item\_id) |
| `audit_log` | id, actor\_id, action, entity, entity\_id, metadata jsonb, at | append-only (no update or delete policy) |

Not in the schema for the prototype: `ticket_transfers` (transfers are Future; `credential_version` already supports them), a friend graph, audience and campaign tables, affiliate payouts.

### Entity relationship diagram

```mermaid
erDiagram
  profiles ||--o{ organization_members : joins
  organizations ||--o{ organization_members : has
  organizations ||--o{ events : runs
  venues ||--o{ events : hosts
  events ||--o{ event_performers : features
  performers ||--o{ event_performers : appears_in
  events ||--o{ ticket_types : offers
  events ||--o{ promo_codes : has
  events ||--o{ event_staff : staffed_by
  profiles ||--o{ event_staff : scans_as
  events ||--o{ inventory_holds : reserves
  inventory_holds ||--|{ inventory_hold_items : contains
  ticket_types ||--o{ inventory_hold_items : reserved_from
  profiles ||--o{ inventory_holds : holds
  profiles ||--o{ orders : places
  events ||--o{ orders : receives
  inventory_holds ||--o{ orders : funds
  orders ||--|{ order_items : contains
  orders ||--o{ payments : paid_by
  payments ||--o{ refunds : refunded_by
  order_items ||--o{ tickets : issues
  profiles ||--o{ tickets : owns
  tickets ||--o{ check_ins : scanned_as
  events ||--o{ crew_plans : planned_in
  crew_plans ||--o{ crew_seats : has
  crew_seats ||--o| inventory_hold_items : holds
  crew_seats ||--o| orders : paid_by
  profiles ||--o{ audit_log : acts
```

### Business rules that the database enforces

1. **Availability** for a tier = `quantity_total - quantity_sold - sum(quantity of active hold items whose hold has not expired, or whose payment is protected)`. It is computed in one function while holding a row lock on the `ticket_types` row, so two simultaneous buyers of the last ticket are serialized: one gets the hold, the other gets "sold out".
2. **Partial consumption:** `confirm_order` consumes only the hold item that belongs to its order and increments `quantity_sold` by that item's quantity. Other items of the same hold stay active. A hold becomes `partially_consumed` while some items are consumed and others active, and `consumed` when none remain active.
3. **Order state machine:** `pending` to `paid` | `failed` | `expired`; `paid` to `refunded` | `partially_refunded` | `cancelled` (event cancelled); `pending` to `refund_required` when a payment succeeds and stock cannot be re-reserved. No other transitions; each transition function checks the current state.
4. **Payment state machine:** `requires_payment` to `processing` to `succeeded` | `failed`; `succeeded` to `refunded`. A refund is a separate row with its own states (`queued`, `processing`, `succeeded`, `failed`), so a failed refund never rewrites payment history.
5. **Ticket state machine:** `valid` to `used` | `refunded` | `cancelled`. Refund and cancellation set the status and increment `credential_version`.
6. **Entry uniqueness:** only one `entered` check-in row can exist per ticket (partial unique index); the second scan returns the first scan's time and gate. Manual entry by lead staff also goes through this constraint and requires a reason.
7. **Totals are recomputed on the server** from ticket types, promo rules and the fee formula; the client total is only a display. Fee formula (prototype assumption, needs validation): 4% of face value + EUR 0.40 per ticket, shown inside the all-in price. Example: face EUR 28.00 becomes EUR 29.52.
8. **Sold counts change only inside `confirm_order()`** and the refund functions, never from client calls.
9. **Event capacity:** the sum of `quantity_total` across active tiers must not exceed `events.capacity`, and `events.capacity` must not exceed the venue capacity; both are checked at publish and on tier edits.
10. **Permissions come from membership rows,** never from client input or a global role (see Authentication below).

### Late payment, refund failure and reconciliation

| Situation | Rule |
| --- | --- |
| Payment succeeds while the hold item is active, or protected because the payment was processing (up to 10 minutes) | `confirm_order` consumes the item and issues tickets. Normal path. |
| Payment succeeds after the item was released | `confirm_order` locks the tier and tries to re-reserve the same quantity in the same transaction. If stock exists, tickets are issued and the order is marked `paid` with a note `late_confirmed`. If not, the order becomes `refund_required` and a `refunds` row is queued with reason `late_payment_no_stock`. The buyer sees: Your payment arrived after the hold expired. We could not secure your seats and will refund you. |
| Payment succeeds for a seat that was removed from a Crew Plan, or after the plan was cancelled | Same rule: re-reserve if possible, otherwise refund. The seat state stays `released`. |
| Refund call fails (network, provider error) | The refund stays `failed` with `last_error`. The retry job runs with backoff (1, 5 and 30 minutes, then hourly, up to 10 attempts). After the last attempt the refund is flagged for manual handling and shown in a Studio banner for the event's organizers. The order stays `refund_required` and is never silently marked `refunded`. |
| Refund succeeds | Refund `succeeded`, payment `refunded`, order `refunded` or `partially_refunded`, tickets `refunded`, audit row written. |
| Webhook missing or delayed | The order stays `pending` with a visible confirming-payment state. The prototype includes a reconciliation script that asks Stripe about orders pending for more than 15 minutes; it runs on demand and from the cron route, and is not claimed as production-grade monitoring. |
| Webhook arrives twice or out of order | The `webhook_events` primary key makes the second one a no-op; state functions reject illegal transitions. |

### Credential issuance, rotation and offline verification

- **Issuance and rotation:** the wallet calls `GET /api/tickets/:id/token` (owner only, rate limited); the server returns a 60-second EdDSA token with `tid`, `eid`, `ver`, `iat` and `exp`, signed with a key identified by `kid`. The wallet refreshes about every 45 seconds while open. Signing keys rotate by adding a new `kid`; old public keys stay verifiable for 24 hours.
- **Revocation:** online scans always check `status` and `credential_version` in the database, so a refund or cancellation takes effect immediately even though already-issued tokens stay cryptographically valid until they expire.
- **Offline verification is a different problem and is not in the prototype.** A short-lived token cannot be checked for current status without a connection, so offline checks need a downloaded manifest and a wider time window. The design constraints are recorded here so a later implementation does not weaken the online guarantees. The manifest is scoped to one event and one staff assignment. It contains only `ticket_id`, `credential_version`, `status` and a display name reduced to first name and last initial, never emails, phone numbers or payment data. It is signed, encrypted at rest on the device with a key that expires at the end of the event day, wiped on sign-out, and each download is written to `audit_log`. Revocations after the download are invisible to the scanner, and two disconnected scanners can admit the same ticket, with the conflict detected only at synchronization. Name lookup in online mode queries the server and never downloads the manifest.

### API specification

Route handlers under `/api`, JSON in and out, every body validated with a Zod schema shared with the client. Errors use one shape: `{ error: { code, message, fields? } }` with HTTP 400, 401, 403, 404, 409 (conflict, such as sold out) or 429. Read endpoints for public data may also be served by server components directly.

| Method and path | Purpose | Auth | Pri | Key behavior |
| --- | --- | --- | --- | --- |
| GET `/api/events` | List with filters (q, category, city, tag, from, to, maxPrice, sort) | Public | M | Published events only; cursor pagination |
| GET `/api/events/:slug` | Event detail with tiers and live availability | Public | M | Availability from the availability function |
| POST `/api/ask` | Natural-language search | Public, rate limited | M | Model returns filters, validated, then SQL; rule-based fallback after 3 s or invalid output; returns interpreted filters, results and reasons |
| POST `/api/holds` | Reserve tickets (single buyer) | User | M | `reserve_inventory`; 409 if not enough; releases the user's previous hold for the same event |
| DELETE `/api/holds/:id` | Release hold | Owner | M | Idempotent |
| POST `/api/orders` | Create order and payment from a hold | User | M | Requires `Idempotency-Key`; recomputes totals; returns client secret or mock confirmation URL |
| GET `/api/orders/:id` | Order status and tickets | Owner or org member | M | Poll target after payment; shows confirming, paid or refund in progress |
| POST `/api/webhooks/stripe` | Payment and refund events | Stripe signature | M | Verify signature, insert into `webhook_events` first, then `confirm_order`, `fail_order` or refund update |
| POST `/api/plans` | Create Crew Plan with one hold and N seat items | User | M | Host seat is `claimed`; plan expires in 15 minutes |
| GET `/api/plans/:id` | Plan and seat status | Link holder | M | Public fields only until sign-in; client polls every 3 s |
| POST `/api/plans/:id/seats/:seatId/claim` | Take a free seat | User | M | `invited` to `claimed`; one seat per user per plan |
| POST `/api/plans/:id/seats/:seatId/orders` | Pay for a seat | Seat holder | M | `claimed` or `payment_failed` to `paying`; order built from this seat's item |
| POST `/api/plans/:id/extend` and `/cancel` | Extend once by 10 minutes; cancel | Host | M | Extension only while open; cancel releases unpaid seats and keeps paid tickets |
| GET `/api/tickets` | My tickets | User | M | Own tickets only |
| GET `/api/tickets/:id/token` | 60-second signed QR token | Owner | M | Ticket must be `valid` |
| POST `/api/checkin` | Validate a token and register entry | Staff for the event | M | Verifies signature, expiry, event, status and version; inserts under the unique constraint; returns result, holder name and first-scan data on duplicates |
| GET `/api/door/:eventId/lookup` | Search by name or ticket code | Staff for the event | M | Server-side query; returns minimal fields |
| POST `/api/checkin/manual` | Manual entry with reason | Lead staff | M | Same constraint, `method = manual`, audit row |
| GET `/api/door/:eventId/occupancy` | Entered count and capacity | Staff for the event | M | Count of `entered` rows |
| POST `/api/studio/events` | Create or autosave draft | Owner, manager | M | Lenient draft validation |
| PATCH `/api/studio/events/:id` | Edit | Owner, manager | M | Optimistic concurrency with `version`; fields locked after sales begin |
| POST `/api/studio/events/:id/publish` | Publish | Owner, manager | M | Runs the checklist; 422 lists blockers |
| `/api/studio/events/:id/tickets` | Tier CRUD | Owner, manager | M | Capacity and window checks |
| GET `/api/studio/events/:id/attendees` and `.csv` | List and export | Org member | M | Tickets and order state; export is audited |
| GET `/api/studio/overview` | KPIs, sales series, pace indicator | Org member | M | Pace = sold versus a linear target to date; plain arithmetic |
| GET `/api/studio/analytics` | Funnel, revenue by tier, channel split | Org member | S | Aggregates |
| POST `/api/studio/events/:id/promo`, `/duplicate`, `/cancel` | Promo codes, duplication, cancellation | Owner, manager | S | Cancellation sets tickets `cancelled` and queues refunds |
| GET `/o/:slug` data | Organizer page | Public | S | Upcoming published events |
| POST `/api/internal/expire-holds`, `/retry-refunds`, `/reconcile` | Cron jobs | Secret header | M | Expire holds except in-flight payments; retry refunds with backoff; reconcile stale pending orders |
| Ticket transfer, admin and Copilot endpoints | Not in the prototype | none | F | Future roadmap |

### Authentication and authorization

- **Authentication:** Supabase Auth with email and password for the demo. Sessions are httpOnly cookies handled by the Supabase server client; middleware refreshes them.
- **Identity versus permissions:** a user is one identity. Permissions are derived per request from `organization_members` (Studio, per organization), `event_staff` (Door, per event) and `is_platform_admin` (future admin console, set only by the service role). Roles are never accepted from the client, and there is no global organizer or staff role. After login, the redirect goes to the page matching the user's memberships; a user with several gets an environment switcher.
- **Authorization layers:** (1) middleware checks the session and coarse area access; (2) every route handler re-checks membership for the specific organization or event; (3) Row Level Security enforces the same rules in the database, so a handler bug cannot expose another organizer's data.
- **RLS policies (summary):** public read on published events, ticket types, venues and performers; users read and write only their own orders, tickets, holds and the crew seats they hold; Crew Plan members see the plan's seat names and statuses but not other members' orders; organization members read rows of their organization, and only `owner` and `manager` write while `viewer` is read-only; event staff read minimal ticket fields for their assigned events; `audit_log` is insert-only for the service role.
- **Service role key** lives only in server environment variables and is used for webhook processing, token signing, cron routes and the Postgres functions that must bypass RLS (`confirm_order`, `check_in`, refund processing). It is never imported into client bundles.
- **Door scope:** a scanner for event A cannot scan event B; the response is `wrong_event` and the attempt is recorded.

## 11. Business logic, edge cases and security

**Correctness in the transactional core outranks every other quality goal.** The rule: no state is ever derived on the client, every money or inventory change happens in one database transaction, and every external event (webhook, scan sync) is idempotent. "Proto" = must be implemented in the prototype (Y), simulated (S) or roadmap (N).

### Edge case matrix: inventory and checkout

| Scenario | Expected behavior | User feedback | Backend handling | Proto |
| --- | --- | --- | --- | --- |
| Two users buy the last ticket at once | Exactly one succeeds | Loser sees a sold-out message with similar tiers | Row lock on `ticket_types` inside `reserve_inventory` | Y |
| Tier sells out during checkout | Existing hold is honored | Timer keeps running | Active hold items count against availability until they expire | Y |
| Hold expires while the user pays | In-flight payment protects the item for up to 10 minutes; a later success follows the late-payment rule | Confirming-payment state, then paid or a refund notice | `protected_until` on the item; expiry job skips protected items | Y |
| Payment succeeds after the item was released | Re-reserve if stock exists, otherwise refund | Clear message either way | `confirm_order` re-reserves under the tier lock or sets `refund_required` and queues a refund | Y |
| Refund call fails | Retried with backoff, then flagged | Order shows refund in progress; organizer sees a banner after the last attempt | `refunds` row with attempts and `next_attempt_at`; retry cron | Y |
| Abandoned checkout | Seats return to sale | None needed | Cron marks holds and items expired every minute; availability also ignores expired holds | Y |
| Payment fails | Hold stays until expiry so the user can retry | Payment failed message with retry | Payment `failed`; order stays `pending` until the hold ends, then `expired` | Y |
| Payment times out or the browser closes | Eventually consistent | Order page shows confirming payment and polls | Webhook is the source of truth; reconciliation script covers missing webhooks | Y (webhook), on-demand (reconcile) |
| Duplicate submit or refresh | One order only | Same order page | Unique (user\_id, idempotency\_key); PaymentIntent created with the same key | Y |
| Webhook delivered twice or out of order | Tickets issued once | None | `webhook_events` primary key; state-checked transitions | Y |
| Payment succeeded but the handler crashed | Customer still gets tickets | Banner: payment received, tickets arriving | Stripe retries the webhook; reconciliation | On-demand |
| Order exists without successful payment | No tickets | Awaiting payment | Tickets are created only in `confirm_order` | Y |
| Price or tier changed during checkout | Price locked for the hold; a deactivated tier cancels the hold | Clear message if the tier went off sale | Price copied into the order at creation | Y |
| Promo expired, unknown or at its limit | Rejected with a reason | Specific reason text | `used_count` incremented inside `create_order` under row lock | Y if S1 built |
| Max tickets per order exceeded | Rejected | Stepper stops at the limit with a note | Smaller of tier and event limits in `reserve_inventory` | Y |
| Event capacity reached | No more sales across tiers | Event full | Sold plus held across tiers checked against `events.capacity` | Y |
| Tier deactivated after sales began | Existing tickets stay valid; no new sales | Tier shows off sale | `is_active` only blocks new holds | Y |
| Unauthenticated user starts to buy | Sent to login, returns to the same selection | Sign in to hold your tickets | `next` parameter; hold created after sign-in | Y |
| Session expires mid-checkout | Re-authenticate without losing the hold | Modal sign-in | Hold is user-bound and survives re-login | Y |
| Browser Back during checkout | No duplicate order | Previous step with state preserved | Step state stored by hold id | Y |
| Mobile network drops | Retry safely | Connection lost, retrying | Idempotent requests with the same key | Y (retry), not tested on real networks |
| Crew Plan: a member never pays | Seat released at expiry; paid seats keep tickets | Plan shows who is unpaid; final state `partially_completed` | Expiry job releases unpaid hold items; plan status computed from seats | Y |
| Crew Plan: one member's payment fails | Only that seat affected; retry until expiry | Seat shows payment failed with retry | Seat `payment_failed`, item stays active | Y |
| Crew Plan: host cancels with paid seats | Unpaid seats released; paid tickets kept | Members told they keep tickets and may request a refund under the event policy | Plan `cancelled`; no automatic refunds | Y |
| Crew Plan: two people claim the same seat | One wins | Second sees seat taken | Row lock on seat; one seat per user per plan | Y |
| Crew Plan: payment arrives for a released seat | Late-payment rule applies | Same messages as single buyer | Re-reserve or refund | Y |

### Edge case matrix: tickets and door

| Scenario | Expected behavior | User feedback | Backend handling | Proto |
| --- | --- | --- | --- | --- |
| Duplicate scan | Second scan refused | Red screen with first scan time and gate | Partial unique index on entered check-ins; result row stored as `duplicate` | Y |
| Invalid or tampered QR | Rejected | Invalid ticket | Signature verification fails before any database read | Y |
| Expired token (older than 60 seconds) | Rejected | Code expired, ask the guest to refresh | Expiry check | Y |
| Refunded or cancelled ticket | Rejected | Refunded or cancelled ticket | Live status check | Y |
| Ticket for another event | Rejected | Wrong event | Event id in the token compared to the scanner's event | Y |
| Ticket owner mismatch | Staff sees the holder's name | Name on the result card | Result includes attendee name for a visual check | Y |
| Screenshot reuse | Stops after 60 seconds; if used within the window, the real holder is flagged at entry | Duplicate warning | Expiry window plus unique entry | Y, with the limits stated in section 7 |
| Live screen relay within the window | Not prevented | Staff compares the name | Documented limit | Not solved |
| Guest has no connection to load the token | Staff looks the guest up by name or code | Result card as normal | Online lookup, or manual entry with a reason by lead staff | Y |
| Scanner loses connectivity | Scanning stops; no offline mode | Offline banner, use manual lookup when back online | Not implemented; design constraints in section 10 | Not built |
| Two disconnected scanners admit one ticket | Cannot be prevented offline; detected only at synchronization | None in the prototype | Future offline mode | Not built |
| Cancelled event | Tickets `cancelled`, refunds queued | Banner in wallet | Studio cancellation runs in one transaction with an audit row | Y if S5 built |
| Door staff outside the event window | Scans rejected unless the event window or demo flag allows | Event not open for entry | Check against `doors_at` minus 2 hours; demo environment flag disables this | Y |
| Ticket transfer, old QR | Transfers are not in the prototype | None | Future: `credential_version` bump already supports it | Not built |

### Edge case matrix: organizer, platform and security

| Scenario | Expected behavior | User feedback | Backend handling | Proto |
| --- | --- | --- | --- | --- |
| Incomplete event | Saved as draft, cannot publish | Checklist naming each missing item | Lenient draft validation, strict publish function | Y |
| Event starts before sales start, or sales end after event start | Blocked | Field-level errors | Check constraints and shared Zod schema | Y |
| Tier totals exceed capacity | Blocked | "Tiers total 1,350; venue capacity is 1,200" | Checked on save and publish | Y |
| Editing after sales began | Price, quantity reductions below sold and date moves are restricted | Locked fields explained; date change prompts a notification | `version` check and field rules | Y |
| Deleting an event with orders | Not allowed; cancel instead | "Cancel the event to refund buyers" | Delete blocked by foreign keys; cancel function | Y |
| Two organizers edit one event | Second save is rejected | "Someone else changed this. Review the update" | Optimistic concurrency on `version` | Y |
| Cross-organizer data access | Denied | 403 or not found | RLS plus handler membership check | Y |
| Role escalation attempt | Denied | 403 | Permissions come only from membership tables; no role is read from client input | Y |
| Empty search or no events in city | Helpful empty state | "Nothing in Cluj this weekend. Try nearby cities" | Fallback query widens radius or dates | Y |
| Missing image | Color-field cover | None | Deterministic fallback from title hash | Y |
| Rate limiting abuse | Throttled | 429 with retry-after | In-memory or Upstash limiter on `/api/ask`, `/api/holds`, `/api/promo/validate`, login | S |
| Malformed input | Rejected | Field errors | Zod on every endpoint | Y |
| Malicious file upload | Rejected | "Use a JPG, PNG or WebP under 5 MB" | Signed uploads limited by MIME type and size; images served from a separate storage origin | Y |
| Database or API failure | Safe failure | Retry banner; no partial states | Transactions; errors logged with request id | Y |

### Security requirements

| Area | Requirement | Prototype status |
| --- | --- | --- |
| Secrets | Service role key, Stripe secret, webhook secret, signing key and model key only in server env vars; none prefixed `NEXT_PUBLIC` | Real |
| Input validation | Zod schemas on every handler; parameterized queries only | Real |
| Payments | Card data never touches the app (Stripe Elements); webhook signature verified | Real |
| QR integrity | Tokens are signed and time-boxed; a QR's content is never trusted without verification and a live status lookup | Real |
| Transport and headers | HTTPS, strict CSP, `X-Content-Type-Options`, frame-ancestors none, secure httpOnly cookies | Real (Vercel defaults plus config) |
| CSRF | SameSite=Lax cookies; state-changing routes accept JSON only and check `Origin` | Real |
| Audit | Refunds, cancellations, role changes, suspensions, manual check-ins written to `audit_log` | Real |
| Rate limiting, bot protection | Per IP and per user limits; queue and bot defenses for hot on-sales | Simple limiter in prototype; production needs a waiting room |
| Backups, monitoring, PCI scope review, DDoS | Required for production | Not in prototype |

## 12. Mock data, demo scenarios and testing

**The seed is generated by one deterministic script, so every demo starts from the same consistent world.** All names, events, people and organizations below are fictional; any resemblance to real events is unintended.

### Seed data strategy

- A `seed.ts` script with a fixed random seed writes everything through the same Postgres functions the app uses (`confirm_order`, `check_in`), so the data cannot violate the rules the app enforces. All dates are anchored to a **reference date, Monday 30 November 2026**. If the seed runs on a later date, every date shifts by the same whole number of weeks, so weekdays and the "this weekend" demo queries stay valid.
- Run order: auth users, profiles, organizations and members, venues, performers, events and tiers, promo codes, then historic orders per event from a sales-velocity curve (early-bird spike, steady middle, last-week lift over the 8 weeks before the reference date), then check-ins for the two completed events.
- Assertions the script runs at the end: `quantity_sold` per tier equals the count of non-cancelled tickets; sold plus active held never exceeds `quantity_total`; sum of tier quantities per event never exceeds event capacity and event capacity never exceeds venue capacity; order totals equal item sums plus fees minus discounts; revenue per event equals the sum of paid orders; check-ins never exceed valid or used tickets; every demo Ask query in this section returns exactly the expected events.
- **Volume (reduced):** 5 organizations, 16 venue records, about 20 performers, 16 events (3 flagship), 26 ticket tiers, about 2,800 orders and 5,900 tickets, 150 synthetic attendee profiles and the 7 demo accounts below. The seed also creates one valid Nocturne ticket for Maya and one refunded Nocturne ticket, both used by the Door scenario. Sell-through is set per event, from 3% for far-future festivals to 100% for sold-out nights, which is enough for realistic charts without long seed runs.
- **Demo flags** (visible as a chip in the interface when active, so nothing simulated passes as real): `PAYMENT_PROVIDER=mock|stripe`, `ASK_MODE=model|rules`, `DEMO_HOLD_SECONDS` (shortens hold expiry, for example to 90 seconds, to show Crew Plan expiry), `DEMO_DOOR_ALWAYS_OPEN=true` (disables the entry-window check).
- Images: 16 event covers and about 20 performer portraits as generated or licensed placeholders in Supabase Storage; the color-field fallback covers anything missing.

### Event catalog (fictional)

Prices are all-in (face value x 1.04 + EUR 0.40), sold counts are seeded values, and "left" is quantity minus sold at the reference date.

| Event | Organization | Category and tags | City | Date (reference) | Capacity | Tiers: all-in price, sold / quantity |
| --- | --- | --- | --- | --- | --- | --- |
| **Nocturne: Warehouse 07** (flagship) | Nocturne Collective | club; techno, house, electronic | Bucharest | Sat 5 Dec 2026 | 1,200 | Early Bird 23.28, 200 / 200 (sold out); General Admission 29.52, 740 / 800 (60 left); Fast Lane 42.00, 150 / 200 (50 left) |
| Concrete Sunrise | Nocturne Collective | club; house, disco, electronic | Bucharest | Sun 6 Dec 2026 | 600 | General Admission 16.00, 280 / 600 |
| Halcyon Arena Night | Halcyon Live | concert; trance, edm, electronic | Bucharest | Sat 5 Dec 2026 | 5,000 | General 47.20, 300 / 4,000; VIP 94.00, 100 / 1,000 |
| Lowlight | Nocturne Collective | club; techno, electronic | Cluj-Napoca | Sat 5 Dec 2026 | 450 | General Admission 12.88, 450 / 450 (sold out) |
| Stage Left Comedy Night | Stage & Summit | culture; comedy, stand-up | Cluj-Napoca | Sat 9 Jan 2027 | 280 | General 14.96, 140 / 280; promo code STAGE10 (10% off) |
| Mercury Hall Presents: Ana Velis | Halcyon Live | concert; indie, pop | Bucharest | Thu 14 Jan 2027 | 1,500 | General 39.92, 250 / 1,500 |
| Old Town Jazz Nights | Carpathian Arts | culture; jazz, live music | Sibiu | Fri 22 Jan 2027 | 350 | General 19.12, 120 / 350 |
| **Carpathian Sessions** (flagship) | Carpathian Arts | concert; folk, indie, live music | Cluj-Napoca | Sat 20 Feb 2027 | 2,400 | Standing 36.80, 300 / 1,500; Seated 57.60, 200 / 800; VIP 125.20, 0 / 100 |
| Founders Summit RO | Stage & Summit | conference; business, tech | Bucharest | Wed 3 Mar 2027 | 800 | Early Bird 125.20, 150 / 200; Standard 187.60, 0 / 600 |
| Midnight Run 10K | Stage & Summit | sports; running | Brasov | Sat 24 Apr 2027 | 2,000 | Registration 31.60, 200 / 2,000 |
| Hyperlink Conf | Stage & Summit | conference; tech, software | Timisoara | Sat 15 May 2027 | 500 | Student 26.40, 40 / 100; Standard 94.00, 20 / 400 |
| Folia Open Air | Carpathian Arts | festival; folk, world, family-friendly | Iasi | Sat 26 Jun 2027 | 4,000 | General 42.00, 120 / 4,000 |
| **Saltwave Festival** (flagship) | Saltwave Productions | festival; pop, electronic, indie | Constanta | Fri 16 to Sun 18 Jul 2027 | 18,000 | 3-Day Pass 125.20, 300 / 12,000; VIP 3-Day 270.80, 150 / 1,500; Saturday Pass 57.60, 50 / 4,500 |
| Tideline | Saltwave Productions | festival; pop, dance | Mamaia | Fri 6 to Sat 7 Aug 2027 | 6,000 | 2-Day Pass 88.80, 150 / 6,000 |
| Autumn Lights (completed) | Carpathian Arts | festival; folk, indie | Sibiu | Sat 17 Oct 2026 | 1,200 | General 36.80, 1,000 / 1,100; VIP 78.40, 80 / 100; 12 tickets refunded; 950 check-ins (89% of valid tickets) |
| Velvet Basement Vol. 4 (completed) | Nocturne Collective | club; house, electronic | Cluj-Napoca | Sat 14 Nov 2026 | 500 | General 16.00, 450 / 500; 9 refunded; 400 check-ins (91% of valid tickets) |

Each event has its own venue record, with capacity equal to or above the event capacity; Cluj Cultural Hall (300) is the venue reused by the Studio demo. Tier quantities sum exactly to event capacity for every event.

### Ask Tessera demo queries and expected results

Ranking is: constraints satisfied, then tickets sold in the last 7 days (the seed sets Nocturne 120, Concrete Sunrise 25, Stage Left Comedy 14, Old Town Jazz 6, Founders 10, Hyperlink 4), then start date. "This weekend" means Friday to Sunday of the next weekend after the query date; at the reference date that is 4 to 6 December 2026. The rule-based fallback must pass all five.

| Query | Interpreted filters | Expected results, in order | Must not appear |
| --- | --- | --- | --- |
| electronic in Bucharest this weekend under 40 euros | tag electronic; city Bucharest; 4 to 6 Dec 2026; max all-in price 40 | 1. Nocturne: Warehouse 07, from 29.52 (Early Bird sold out, 60 General left). 2. Concrete Sunrise, from 16.00 | Halcyon Arena Night (cheapest 47.20), Lowlight (Cluj), Mercury Hall (not electronic, other date) |
| something cultural in Cluj or Sibiu in January under 20 euros | category culture; cities Cluj-Napoca, Sibiu; January 2027; max 20 | 1. Stage Left Comedy Night (9 Jan, 14.96). 2. Old Town Jazz Nights (22 Jan, 19.12) | Mercury Hall (Bucharest, concert), Carpathian Sessions (February) |
| tech conference in Bucharest or Timisoara | category conference; tag tech; cities Bucharest, Timisoara | 1. Founders Summit RO (3 Mar 2027, from 125.20). 2. Hyperlink Conf (15 May 2027, from 26.40) | Any non-conference event |
| running event in Brasov this spring | tag running; city Brasov; 20 Mar to 20 Jun 2027 | 1. Midnight Run 10K (24 Apr 2027, 31.60) | Any other event |
| jazz in Constanta | tag jazz; city Constanta | No results. The empty state shows the interpreted filters and offers to drop the city: Old Town Jazz Nights (Sibiu, 22 Jan 2027, 19.12) | Saltwave Festival |

### Demo accounts (fictional, seeded)

| Identity and permissions | Email | Password | Notes |
| --- | --- | --- | --- |
| Attendee | `maya@demo.tessera.test` | `Demo!2026` | Has one seeded Nocturne ticket (valid, not entered) and past orders |
| Attendee (friend) | `luca@demo.tessera.test` | `Demo!2026` | Used in the Crew Plan scenario |
| Studio owner of Nocturne Collective | `dani@nocturne.demo.test` | `Demo!2026` | Owns the organization |
| Studio manager, same organization | `sara@nocturne.demo.test` | `Demo!2026` | Shows team access |
| Studio viewer, same organization | `mihai@nocturne.demo.test` | `Demo!2026` | Read-only; writes are refused |
| Door lead for Nocturne | `tudor@nocturne.demo.test` | `Demo!2026` | `event_staff` lead on Nocturne only; cannot scan other events |
| Platform admin | seeded only | none | `is_platform_admin = true`, no interface in the prototype |

A reset command (`npm run seed:reset`) rebuilds the demo database between presentations; the admin console is not part of the prototype. These credentials must exist only in the demo environment.

### Scenario 1: Attendee (target time: 3 minutes)

| Step | Page | Expected behavior |
| --- | --- | --- |
| 1. Open the platform | `/` | Feed loads with hero and collections in under 2 s |
| 2. Ask: electronic in Bucharest this weekend under 40 euros | `/ask` | Interpreted-filter chips appear; results are exactly Nocturne: Warehouse 07 first, then Concrete Sunrise, each with a reason line (section 12 table) |
| 3. Open Nocturne | `/events/nocturne-warehouse-07` | Lineup, tiers, live availability: Early Bird sold out, General Admission 60 left, Fast Lane 50 left; all-in prices shown |
| 4. Choose 3 General Admission and start a Crew Plan | Event page, then `/plans/[id]` | Plan page with 3 seats (host claimed), invite link and one shared countdown; General Admission shows 57 left to everyone else |
| 5. Open the link as Luca in a second browser, claim a seat and pay | `/plans/[id]` | Luca's seat becomes paid; the other seat is still unclaimed |
| 6. Pay as Maya | Checkout | Test card `4242 4242 4242 4242` (or the mock provider, shown as a chip); order shows confirming, then paid; seat paid |
| 7. Let the hold expire (the demo sets 90 seconds) | `/plans/[id]` | The unclaimed seat is released, the plan becomes partially completed, General Admission shows 58 left, and the two paid tickets are untouched |
| 8. Open the wallet and a ticket | `/account/tickets` and `/account/tickets/[id]` | Ticket status badge and a QR that refreshes about every 45 seconds with a visible countdown |

The default path is one buyer, one payment: select tickets, pay, see tickets, without any plan. Run it as a variation with Maya buying 1 Concrete Sunrise ticket (16.00).

**Success criteria:** the five Ask queries return exactly the expected events; General Admission availability moves 60, 57, 58 as described; the hold timer counts down on both browsers; tickets appear without a manual refresh; the QR changes visibly; no order is created without a payment attempt.

### Scenario 2: Organizer (target time: 4 minutes)

| Step | Page | Expected behavior |
| --- | --- | --- |
| 1. Log in as Dani | `/login` | Redirect to `/studio` because of the Nocturne Collective membership |
| 2. Read the overview | `/studio` | KPIs for the organization (revenue, tickets sold), sales chart for the last 8 weeks, and a pace indicator on Nocturne (1,090 of 1,200 sold against a linear target) |
| 3. Create an event | `/studio/events/new` | 7-step wizard for a culture event (Spring Open Mic, Cluj Cultural Hall); autosave indicator after each step |
| 4. Add tiers | Wizard step 5 | Tiers totalling 350 against a venue capacity of 300 are blocked with a clear message; correcting to 300 passes |
| 5. Publish | Wizard step 7 | Checklist lists blockers until fixed; the event then appears at `/explore` and in Ask results |
| 6. Buy a ticket as Maya in another browser | Event page and checkout | Purchase completes without any manual database step |
| 7. View attendees | `/studio/events/[id]` Attendees tab | Maya's order appears within 5 seconds with ticket and order state; CSV export downloads the list |
| 8. Check permissions | Log in as Mihai (viewer) | Studio is read-only; edits and publish are refused |

If Should-have items are built, add: duplicate the event (S3), view the channel split after opening the event with `?ref=instagram` (S4, S6).

**Success criteria:** an event created in the demo is purchasable in Scenario 1 style without manual steps; the capacity check blocks the invalid tier total; a viewer cannot write; no data of another organization is visible.

### Scenario 3: Door (target time: 2 minutes)

| Step | Page | Expected behavior |
| --- | --- | --- |
| 1. Log in as Tudor | `/login` | Redirect to `/door/[nocturne-event-id]` |
| 2. Open the scanner | `/door/[eventId]` | Camera view where supported, plus a paste field; occupancy bar shows 0 entered |
| 3. Scan Maya's current ticket token | Same | Green full-screen result: valid, Maya R., General Admission; occupancy 1 |
| 4. Scan the same ticket again | Same | Red result: already entered, with the time and gate of the first scan |
| 5. Paste an expired token (older than 60 seconds) | Same | Result: code expired, ask the guest to refresh |
| 6. Paste the token of a refunded ticket (seeded) | Same | Result: refunded ticket |
| 7. Search for Luca by name | Lookup field | Finds Luca's ticket without downloading any list |
| 8. Manual entry for a guest without a working phone | Lookup result, lead action | Requires a reason; recorded as manual and audited |

The entry-window check is disabled in the demo environment (`DEMO_DOOR_ALWAYS_OPEN`). There is no offline step, because offline mode is not built.

**Success criteria:** the duplicate result always shows the first scan's time and gate; expired and refunded tokens are rejected; a scan for another event returns wrong event; occupancy matches the number of entered rows; lookup returns only minimal fields.

### Testing strategy

Automated tests concentrate on money, inventory, tokens and access, not coverage percentage. The tests marked P0 are the acceptance gate for the phases that introduce them (section 13).

| ID | Priority | Test | Layer |
| --- | --- | --- | --- |
| T1 | P0 | 50 concurrent holds on a tier with 10 seats: exactly 10 succeed, none oversell | Integration against a real Postgres |
| T2 | P0 | Webhook delivered twice and out of order: one set of tickets | Integration |
| T3 | P0 | Payment succeeds after the hold item was released: re-reserve if stock exists, otherwise order `refund_required` and a refund is queued | Integration |
| T4 | P0 | Same idempotency key twice creates one order and one payment | Integration |
| T5 | P0 | Crew Plan: 3 seats, 2 paid, 1 unpaid at expiry: paid seats keep tickets, the unpaid seat is released, plan is `partially_completed`, availability restored | Integration |
| T6 | P0 | Crew Plan: payment in flight at expiry is protected; failed payment returns the seat to `payment_failed` and allows retry | Integration |
| T7 | P0 | Duplicate scan returns the first scan's data; concurrent scans of one ticket produce one `entered` row | Integration |
| T8 | P0 | Token tests: tampered, expired (over 60 s), wrong event, wrong `ver` after refund all rejected | Unit |
| T9 | P0 | RLS: organization A cannot read or write organization B data; viewer cannot write; scanner for event A cannot scan event B; user cannot read other users' tickets | Integration |
| T10 | P1 | Refund failure: retried with backoff, order stays `refund_required` until success | Integration |
| T11 | P1 | Fee, promo and total calculation (integer cents, rounding: 28.00 becomes 29.52) | Unit |
| T12 | P1 | State machines reject illegal order, payment, ticket and seat transitions | Unit |
| T13 | P1 | Publish checklist, date rules, capacity rule (350 tiers on a 300 venue rejected) | Unit |
| T14 | P1 | Ask Tessera: the five demo queries return exactly the expected events with the model and with the rule-based fallback; malformed model output is rejected | Unit and integration |
| T15 | P1 | Seed assertions all pass from an empty database | Script |
| T16 | P1 | The three demo scenarios end to end | Playwright |
| T17 | P2 | Form validation messages; keyboard path through checkout | Playwright |
| T18 | P2 | Responsive snapshots at 390, 768 and 1280 px; axe scan on key pages | Playwright plus axe |

## 13. Delivery plan, roadmap and risks

**The plan protects the core ticketing flow and the organizer experience first, then adds the differentiating pillars, and holds a fixed budget of 38 working hours with 2 hours of buffer.** Assumption: one developer working with an AI coding agent; the 48 wall-clock hours include roughly 10 hours of sleep, meals and interruptions. The phase order follows the Phase column of the feature table in section 6, which is the single source of priorities. Should-have items get no scheduled hours: they are built only from buffer time, in the order listed below, after every Must-have acceptance test passes.

### 48-hour implementation plan

| Phase | Working hours | Features | Tasks | Acceptance criteria (must pass to leave the phase) |
| --- | --- | --- | --- | --- |
| P0 Setup | H0 to H2 (2 h) | Foundations | Repository, Vercel and Supabase projects, environment variables, design tokens, fonts, base components (button, card, input, stepper), seed script skeleton | A styled page is deployed; Supabase connected; secrets only in server environment |
| P1 Transactional core | H2 to H8 (6 h) | F3, F9 | Migrations with constraints and RLS; `reserve_inventory`, `create_order`, `confirm_order`, `fail_order`, refund functions, `expire_holds`; auth with memberships; seed v1 (venues, events, tiers) | T1, T2, T3, T4, T8, T9, T12 pass |
| P2 Attendee flow | H8 to H16 (8 h) | F1, F2, F4, F5 | Feed, search and filters; event page with availability; checkout with Stripe test and the mock provider; webhook; order page with confirming state; wallet; token endpoint and QR ticket; seed v2 (historic orders) | Scenario 1 steps 1, 3, 6 and 8 and the single-buyer variation work with the mock provider |
| P3 Organizer Studio | H16 to H22 (6 h) | F10, F11, F12 | Overview with KPIs, chart and pace indicator; 7-step wizard with autosave and publish checklist; tier management; attendee list and CSV | Scenario 2 steps 1 to 8 work; T13 passes |
| P4 Door | H22 to H25 (3 h) | F6 | Scanner and paste field, result screens, occupancy, name lookup, manual entry for leads | Scenario 3 steps 1 to 8 work; T7 passes |
| P5 Crew Plans | H25 to H30 (5 h) | F7 | Plan creation with per-seat hold items, invite link, claim, per-seat payment, expiry and release, plan states | T5 and T6 pass; Scenario 1 steps 4 to 7 work |
| P6 Ask Tessera | H30 to H32 (2 h) | F8 | Model call with schema validation, SQL ranking, reasons, rule-based fallback | T14 passes for all five demo queries in both modes |
| P7 Polish and proof | H32 to H36 (4 h) | All | Responsive pass at 390, 768 and 1280 px, motion on selection and QR, empty and error states, disclosure chips, seed assertions (T15), Playwright run of the three scenarios (T16), demo reset | Three scenarios pass twice from a clean reset; Lighthouse performance 85 or higher on home and event pages (mobile profile) |
| Buffer | H36 to H38 (2 h) | Should-have items | In this order: S3 event duplication, S2 organizer page, S1 promo codes, S4 referral tracking, S6 analytics, S8 map, S7 ticket transfer, S5 cancellation | Each Should item ships only with its own tests passing and the three scenarios still green |

### Scope control

| Tier | Contents (IDs from section 6) |
| --- | --- |
| **Must have (12)** | F1 discovery, F2 event page, F3 availability and holds, F4 checkout and payment, F5 wallet and QR ticket, F6 Door online core, F7 Crew Plans, F8 Ask Tessera, F9 authentication and scoped permissions, F10 Studio overview, F11 event wizard, tiers and publishing, F12 attendee list and CSV export |
| **Should have (8)** | S1 promo codes, S2 public organizer page, S3 event duplication, S4 referral links and channel split, S5 event cancellation with refund queue, S6 analytics page, S7 ticket transfer, S8 map view |
| **Nice to have (1)** | N1 favorites and in-app notifications |
| **Future roadmap** | Offline door mode and multi-scanner synchronization, Organizer Copilot and forecasting, admin console, affiliate payouts, audience management and campaigns, team invitation interface, waiting list and resale, wallet passes, dynamic pricing, seat maps, friend graph, all-or-nothing Crew Plans, email delivery, payouts and reconciliation reports, multi-currency and tax, stateful ticket journey, post-event recap |

### Cut criteria

| Checkpoint | Criterion | If missed |
| --- | --- | --- |
| H8 to H10 | T1 to T4 and T9 pass | Stop all feature work until they pass; shift every later phase by the delay; the delay is taken from Crew Plans and Ask Tessera first |
| H14 | Checkout completes end to end with the mock provider | If Stripe test mode is not working, ship mock-only and show the mock chip; never claim real payments |
| H22 | An event created in the wizard is publishable and purchasable | If not by H24: reduce the wizard to 4 steps (basics, schedule, tiers, publish), use a manual save instead of autosave, drop the CSV export |
| H25 | Duplicate detection (T7) passes | Drop camera scanning and keep the paste field; drop the manual-entry screen but keep name lookup |
| H30 | T5 and T6 pass | If late: simplify to host plus up to 3 invited seats, no retry button, no extension, but keep expiry, release and no-oversell. If T5 still fails at H34: remove Crew Plans from the demo and say so, rather than show it unreliable; Scenario 1 then uses the single-buyer path |
| H32 | The Ask model route returns valid filters | Otherwise run rules-only mode and show the rules-mode chip |
| H36 | A scenario fails twice from a clean reset | Cut motion and polish first; never cut tests T1 to T9 |

**Never cut:** holds and inventory tests, late-payment handling, duplicate detection, the visual quality of the event page, the wallet and the Studio overview. **Nothing simulated is shown as complete:** the mock payment provider, rules-only Ask mode, shortened demo holds and the disabled door-window check each show a visible chip, and offline door mode, transfers, Copilot and the admin console are not demonstrated at all.

### Product roadmap beyond the prototype

| Stage | Scope | Major investments and dependencies |
| --- | --- | --- |
| MVP (first real organizer) | Real payouts via Stripe Connect, email delivery, tax and VAT handling, refund policy engine and a complete cancellation and refund workflow (S5), public organizer pages (S2), promo codes (S1), referral and channel tracking (S4), event duplication (S3), team invitation interface, attendee export, support tooling, GDPR consent and data export, production monitoring and reconciliation reports | Legal entity, payment compliance, email provider, legal review of refund rules |
| V1 (complete platform) | Ticket transfer (S7), offline door mode with a scoped, encrypted manifest and multi-scanner synchronization, admin console, reserved seating, waiting list and face-value resale, affiliate mechanisms with payouts, waiting-room queue for hot on-sales, wallet passes and native wrappers, scanner hardware support | Seat map engine, load testing, device security review, app store accounts |
| V2 (audience, intelligence and social) | Organizer audience management (followers, segments, campaigns), Organizer Copilot with forecasting, personalization from behavior, friend graph, optional dynamic pricing controlled by the organizer, all-or-nothing Crew Plans with longer holds (authorize then capture), stateful ticket journey and post-event recap | Consent and privacy model, messaging provider, enough real data for models |
| V3 (ecosystem) | Public API and webhooks, white-label sites, marketplace and calendar integrations, partner programs, multi-currency and regional compliance | API governance, partner support, regional legal review |

**Monetization:** per-ticket service fee (the prototype's 4% + EUR 0.40 is an assumption to be tested against Luma, DICE and Eventbrite pricing), optional subscription for advanced organizer tools, and paid promotion inside discovery. **Network effects:** each organizer's followers and crew plans bring new attendees; each attendee's wallet brings repeat purchases to every organizer; shared scanner data improves fraud detection. The path from ticketing provider to ecosystem is identity (wallet), then relationships (crews and follows), then services (resale, merchandise, travel).

### Risks, assumptions and trade-offs

| Risk | Impact | Mitigation |
| --- | --- | --- |
| 12 Must-have features in 38 working hours is tight, and Crew Plans is the riskiest | An unreliable pillar weakens the demo | Phase order protects the core; explicit cut criteria; Crew Plans can be removed from the demo rather than shown broken |
| Stripe or model API outage during the demo | Demo fails | Mock payment provider and rules-only Ask mode, switched by environment variables and shown as chips |
| Camera scanning is unreliable in browsers | Door demo stalls | Paste field and a prepared token list |
| A 15-minute Crew Plan hold may be too short for real groups | Plans expire before friends decide | Fixed for the prototype; validate with users; longer holds need authorize-then-capture payments (V2) |
| 60-second tokens and 45-second refresh on poor mobile connections | Guests cannot show a fresh QR at crowded venues | Manual lookup by name or code at the door; test on a throttled network; consider a wider window if needed |
| Door mode is online only | Venues with bad connectivity cannot use it | Stated plainly; offline mode is V1 with the privacy constraints in section 10 |
| Row-lock serialization limits throughput on a hot on-sale | Fine for a prototype, a bottleneck at scale | Production: queue plus per-tier counters in a fast store (V1) |
| The rotating QR is relayed by a live screen share | Residual fraud | Stated openly; staff compares the holder's name; device binding in V1 |
| Competitor facts came from comparison pages with commercial interest, and the review was not exhaustive | Market claims may be off | Verify on official pages; differentiation is presented as a hypothesis |
| Seed dates shift with the run date | A demo query may stop matching | Dates shift by whole weeks; seed assertions check every demo query |
| Fictional data mistaken for real events | Reputational risk | Demo banner and fictional-data notice |

### Decisions that remain assumptions and need validation

| Assumption | Why it is uncertain | How to validate |
| --- | --- | --- |
| Fee of 4% + EUR 0.40 per ticket, all-in price shown to the buyer | Placeholder; competitor fees are inconsistent across sources | Compare with official pricing pages and EPS economics; test with two organizers |
| EUR only, VAT-inclusive prices, refund policy chosen per event from three options | Legal and tax rules vary by country and event type | Legal review for each launch market |
| Crew Plan hold of 15 minutes (one 10-minute extension) | Real groups decide slowly | User tests with groups of 3 to 6; compare with authorize-then-capture |
| Per-seat payment with partial completion, not all-or-nothing | Some groups will expect everyone or no one | Interview users; measure how often plans complete fully |
| Token validity 60 seconds, refresh about every 45 seconds | Depends on mobile connectivity at venues | Throttled-network tests; pilot at a real door |
| The door has a network connection | Many venues do not | Venue survey with EPS operations before building offline mode |
| Model response within 3 seconds, with a rules fallback | Latency and cost unknown | Measure over 100 test queries; track fallback rate |
| Brand name Tessera | Trademark and domain availability not checked | Trademark search |
| Demo hold of 90 seconds and the disabled door window | Demo conveniences, not product rules | Remove in non-demo environments; show chips while active |
| Seed economics (sell-through, order sizes) | Invented for realism | Replace with EPS anonymized aggregates if available |
| Organizer tools chosen for the prototype (pages, referral, duplication, export) | Based on reasoning, not organizer research | Interview 5 organizers across festival, club, conference and sports formats |

### Final implementation checklist

- [ ] Repository, Vercel project and Supabase project created; environment variables set (no secret prefixed `NEXT_PUBLIC`)
- [ ] Migrations applied: tables, constraints, partial unique indexes, RLS, functions `reserve_inventory`, `create_order`, `confirm_order`, `fail_order`, `check_in`, `expire_holds` and the refund functions
- [ ] Seed script runs from empty and passes its assertions, including the five Ask queries
- [ ] Authentication and membership-based redirects verified for the seven demo identities
- [ ] T1 to T9 pass (concurrency, webhook idempotency, late payment, Crew Plan expiry, duplicate scan, token rejection, RLS)
- [ ] Stripe test webhook configured; mock provider switch tested; chips visible when mock or rules mode is on
- [ ] Signing key generated with a `kid`; public key published; token expiry and refresh verified
- [ ] Crew Plan flow works across two browsers, including expiry with the 90-second demo hold
- [ ] Ask Tessera passes the five demo queries with the model and with the rule-based fallback
- [ ] A Studio event created in the wizard is published, found in Explore and Ask, and purchasable
- [ ] Door scenario passes, including duplicate, expired, refunded and wrong-event results
- [ ] Responsive pass at 390, 768 and 1280 px; axe scan has no serious issues on key pages
- [ ] Three scenarios rehearsed twice from a clean reset (`npm run seed:reset`)
- [ ] Demo banner and fictional-data notice present; nothing simulated is presented as complete

### Where each requested deliverable lives

| Requested item | Section |
| --- | --- |
| Concise list of changes in this revision | Revision summary (top of the document) |
| Complete revised blueprint | Sections 1 to 13 |
| Vision, positioning, competitive analysis | 1, 2, 3 |
| Personas, journeys | 4, 5 |
| Feature inventory with MUST / SHOULD / FUTURE | 6 and the scope table in 13 |
| Pillars: Crew Plan state machine, Living Ticket, Ask Tessera, Door | 7 |
| Sitemap and routes | 8 |
| UX/UI direction, design system, components | 9 |
| Architecture, schema, ER, API, authentication, late payment and refunds, credential and offline design | 10 |
| Edge cases and security | 11 |
| Seed data, demo scenarios, Ask queries, testing | 12 |
| 48-hour plan, cut criteria, roadmap, risks, assumptions to validate, checklist | 13 |
