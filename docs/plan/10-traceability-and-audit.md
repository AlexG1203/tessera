# TESSERA — IMPLEMENTATION PLAN
## FINAL — Plan self-audit, quality gate and Blueprint-to-Implementation Traceability Matrix

---

## A. What this plan has and has not been verified against (read first)

**Verified during planning (scripts run, results recorded in the plan):**
- Catalog arithmetic of BP §12: 16 events, 26 tiers, **5,940 tickets sold**, every event's tier quantities sum to its capacity, every all-in price equals `face × 1.04 + 0.40` with whole-euro face prices; Nocturne Collective sold 2,270 across its four events; Autumn Lights and Velvet check-in percentages (88.95 % and 90.7 %) only hold if refunded tickets stay counted as sold (R-11).
- All 21 blueprint weekdays are correct; Europe/Bucharest offsets (UTC+2 in winter, UTC+3 from 28 Mar 2027) — seed must build times from local wall clock.
- "This weekend" rule (R-34) resolves to 4–6 Dec 2026 from Sun 29 Nov through Sat 5 Dec (seed shift N = 0), and rolls to 11–13 Dec from Sun 6 Dec.
- Nocturne pace state by day (on pace through 2 Dec; behind from the afternoon of 3 Dec).
- WCAG contrast ratios for every token pair (R-27): **Terracotta on Sand 4.10 and Warning on Sand 3.92 fail for normal text**; Warning on Paper passes narrowly at 4.56.
- Cross-reference sweep: R-01…R-34 all defined and referenced; all 24 endpoint paths and all 48 SQL functions named in the catalogue appear in their detailed sections; T1…T18 each appear in ≥ 5 files; no bare `now()` remains in SQL (one fixed during this audit).

**NOT verified (the plan cannot honestly claim these):**
1. **No SQL has been executed.** All SQL in Part III is a reference implementation written from design, never compiled against Postgres. Expect syntax and type fixes; the *structure, lock order and decision tables* are the binding part (§18 preamble). The tests T1–T4, T9, X1, X2 exist precisely to catch what I got wrong.
2. **Library/service specifics to check at build time** (each is marked **VERIFY** in the text): Next.js version (`proxy.ts` vs `middleware.ts`); Tailwind v4 vs v3; Stripe API version and exact refund event names; `messages.parse` combined with `output_config.effort` and `format` in the installed Anthropic SDK; structured-output schema limits; Supabase publishable/secret key naming; nonce-based CSP with Next rendering; `pg_cron` availability on the chosen plan; Vercel Cron plan limits.
3. **Task durations in §54 are my judgment, not measurements.** Re-calibrate at H8.
4. **Ask latency (3 s budget) with `claude-opus-5-5`** is unmeasured (R-26); the live script exists to measure it.
5. **Visual taste** (editorial look, procedural covers) cannot be verified by tests; §44 requires a human review.

---

## B. Final cross-section consistency audit of this plan

| # | Check | Result |
|---|---|---|
| 1 | Order vs payment machines (R-03/R-04) identical in §18.5, §21.5 `ui_state`, §23.4, T2/T3/T6, CP-09 | consistent: payment attempt `failed`, order stays `pending`; `fail_order` is only "abandon"; late success lifts `expired|failed` |
| 2 | Hold durations (R-05) identical in §13, §21 #12, §32, §59.0 | consistent: checkout 600 s, crew 900 s (overridable by `DEMO_HOLD_SECONDS`), extension 600 s, protection 600 s |
| 3 | Lock order (§19.2) obeyed by every function in §18 | consistent after review; `_release_hold_items` and the lazy hooks are described in prose only — the coding agent must apply the same order (X1 stress test is the proof) |
| 4 | Tier-lock rule R1 vs `begin_payment`, `create_payment_attempt`, `cancel_crew_plan`, `set_ticket_type_active`, `_on_payment_*` | consistent: all take L1 first |
| 5 | Ticket transfer excluded everywhere (R-01) | consistent; scope-guard test (§64) enforces |
| 6 | No global role; `profiles` has no `role` (R-02) | consistent in §16, §20, §22, §34 |
| 7 | Door online-only (R-07) | consistent; no offline UI; wallet cache is display-only and optional |
| 8 | `quantity_sold` never lowered by refunds (R-11) vs seed A1 and S5 | consistent; S5 is the only lowering path and is documented |
| 9 | Fee formula identical in SQL (§18.1), TS (§23.6), seed (§45.2) | consistent; T11 compares them over 100,000 values |
| 10 | Feature flags default false and navigation hides unbuilt items (R-16) | consistent in §38, §61 |
| 11 | Service-role usage minimised | public reads use anon RLS client and two whitelisted read-only functions; definer functions service-only (R-20) |
| 12 | Demo scenarios vs seed facts | consistent: Maya/Luca/refunded tickets (R-28), Nocturne availability 0/60/50, 1,090 of 1,200, last-7-day quotas, five Ask queries |
| 13 | Same migration numbering vs build order | resolved with the logical-ID note in §17 |

**Residual risks the audit could not remove:** (a) the volume of SQL in P1 versus the time budget (§54.1); (b) the 90 s demo hold may be too tight for two logins and two payments — the plan lets you choose 90–150 s and rehearse (§59.0); (c) "Behind" on the pace card from 3 Dec could surprise an audience; the demo script says to state it plainly.

---

## C. Final quality gate (your §17 list)

| Gate item | Where satisfied |
|---|---|
| Every MUST feature covered | §26–§37 (F1–F12) |
| Every important blueprint section translated | traceability matrix below |
| Every database table accounted for | §16 (all 22 core tables + `promo_codes`, `app_settings`; `notifications`/`favorites` excluded, §62) |
| Every critical DB function specified | §18 (catalogue in §18.0, SQL for the critical ones) |
| Every API endpoint covered | §21 (index of 37 rows; S-endpoints in §61) |
| Every route accounted for | §38.1 (MUST), §38.3 (optional/future/excluded) |
| Every major UI component covered | §39.2 (24 named + support) |
| All four pillars specified | Crew §32 · Living Ticket §25 + §30 · Ask §33 · Door §31 + §18.8 |
| Crew Plan transitions consistent | §18.7, §32, CP-01…16 |
| Payment/order states consistent | row 1 above |
| Inventory transactionally safe | §19, T1/T3/X1/X2, I-01 |
| RLS and authorization explicit | §20, T9 |
| Token generation and validation explicit | §25, T8 |
| Ask cannot hallucinate catalog data | §33.1 (model returns filters only; reasons from DB fields) |
| Door correctly online-only | §31, R-07 |
| Seed matches demo scenarios | §45, A1–A16 |
| T1–T18 covered | §49 |
| Three demo scenarios executable | §59 |
| 48-hour schedule realistic, with dependencies and cuts | §54–§57 (and states the budget is ~1.5× over serially) |
| Future features not included | §64 + scope-guard |
| Mocked functionality disclosed | chips (§2.2), §58.12, §59.0 |
| EPS boundary explicit | R-06 |
| No architectural contradictions | §B |

---

## D. Blueprint-to-Implementation Traceability Matrix

Status key: **Planned** = fully specified here, not yet built · **Planned (cut candidate)** = elastic under §57 · **Excluded** = deliberately not in the prototype · **Reconciled** = blueprint conflict resolved in the Decisions Register.
Priority = M/S/N/F as in BP §6. Phase = BP phase. Plan references are section numbers (file in parentheses on first use: 01 overview · 02 foundation · 03a schema · 03b functions · 03c RLS · 04a API · 04b auth/payments/tokens · 05a/b/c features · 06 frontend · 07a seed · 07b tests · 08a schedule · 08b deploy/demo · 09 optional).

| # | Blueprint section / requirement | Plan section | Phase | Pri | Acceptance test | Status |
|---|---|---|---|---|---|---|
| 1 | §1 Vision, principles, "say what is simulated" | §2.2, §58.12, §59.0 (01, 08b) | P0, P7 | M | demo chips checklist §60 | Planned |
| 2 | §1 Brand names Tessera / Studio / Door / EPS | §2, R-06 | P0 | M | footer wording review | Reconciled |
| 3 | §1 "Built on the EPS engine" | R-06 | — | — | README states standalone | Reconciled |
| 4 | §1 Four layers table (discovery, ticketing, operations, experience) | §4, §26–37 | P2–P4 | M | Scenarios 1–3 | Planned |
| 5 | §2/§3 Positioning, competitive analysis, hypotheses | not implemented (context only); disclosure in copy rules §44 | — | — | — | Planned (docs only) |
| 6 | §4 Personas Maya/Dani/Tudor/Ioana | §46 demo accounts | P1 | M | AUTH-2 | Planned |
| 7 | §4 "Ticket that works offline" | R-07 | — | — | no offline claims scan | Reconciled |
| 8 | §4 Admin console persona | §64 | — | F | scope-guard | Excluded |
| 9 | §5 Attendee journey | §4, §26–32, §59.1 | P2, P5 | M | Scenario 1 | Planned |
| 10 | §5 "transfer by link", "offline-verifiable token" | R-01, R-07 | — | — | scope-guard | Excluded |
| 11 | §5 Organizer journey (7-step wizard, checklist, pace, attendees) | §35–37, §59.2 | P3 | M | Scenario 2, T13 | Planned |
| 12 | §5 "AI-assisted description", "forecast curve" | R-16, R-22 | — | F | pace label "Target pace" | Excluded |
| 13 | §5 Staff journey (event-scoped access code) | R-02 | P1 | M | AUTH-3 | Reconciled |
| 14 | F1 Discovery | §26 (05a) | P2 | M | T16 S1 step 1, exact filters | Planned |
| 15 | F2 Event page | §27 | P2 | M | Scenario 1 step 3 | Planned |
| 16 | F3 Availability and holds | §18.2–18.3, §19, §28 | P1/P2 | M | T1, X1, X2, I-01 | Planned |
| 17 | F4 Checkout and payment | §21.5, §23, §29 | P2 | M | T2, T3, T4, T6, T11 | Planned |
| 18 | F5 Wallet and Living Ticket | §25, §30 | P2 | M | T8, QR rotation | Planned |
| 19 | F6 Door online core | §18.8, §21.8, §31 | P4 | M | T7, Scenario 3 | Planned |
| 20 | F7 Crew Plans | §18.7, §21.6, §32 (05b) | P5 | M | T5, T6, CP-01…16 | Planned |
| 21 | F8 Ask Tessera | §33 | P6 | M | T14, ASK-* | Planned |
| 22 | F9 Auth and scoped permissions | §20, §22, §34 | P0–P1 | M | T9, AUTH-1…9 | Planned |
| 23 | F10 Studio overview | §35 (05c) | P3 | M | Scenario 2 steps 1–2, X11 | Planned |
| 24 | F11 Wizard, tiers, publish checklist | §36, §18.9 | P3 | M | T13, Scenario 2 steps 3–6 | Planned (cut candidate: autosave, steps) |
| 25 | F12 Attendee list and CSV | §37, §21 #33 | P3 | M | X7, Scenario 2 step 7 | Planned (cut candidate: CSV) |
| 26 | S1 Promo codes | §61.3 | slack | S | T11 promo cases | Planned (optional) |
| 27 | S2 Public organizer page | §61.2 | slack | S | page tests | Planned (optional) |
| 28 | S3 Event duplication | §61.1 | slack | S | tests §61.1 | Planned (optional) |
| 29 | S4 Referral links | §61.4 | slack | S | tests §61.4 | Planned (optional) |
| 30 | S5 Event cancellation and refunds | §61.7 | slack | S | tests §61.7, T10 | Planned (optional, last) |
| 31 | S6 Analytics page | §61.5 | slack | S | tests §61.5 | Planned (optional) |
| 32 | **S7 Ticket transfer** | R-01, §61.8, §64 | — | S→excluded | scope-guard | **Excluded** |
| 33 | S8 Map view | §61.6 | slack | S | tests §61.6 | Planned (optional) |
| 34 | N1 Favorites, notifications | §62 | — | N | none | Excluded |
| 35 | §6 Organizer capabilities table (team permissions: roles day one, invitation UI Future) | R-02, §20, §64 | P1 | M | T9 | Planned |
| 36 | §6 Roadmap items | §63 | — | F | — | Excluded |
| 37 | §7 Crew Plans state machine (seat and plan tables, diagram) | §18.5 machines, §18.7, §32 | P5 | M | T5, T6, T12 | Planned |
| 38 | §7 Living Ticket claims, fraud table, token model, revocation | §25.2–25.6 | P2/P4 | M | T8 | Planned |
| 39 | §7 Ask: category-agnostic filters, ranking, failure handling | §33.2–33.9 | P6 | M | T14 | Planned |
| 40 | §7 Door Mode reliable core, offline deferred | §31, R-07 | P4 | M | T7; no offline artefacts | Planned/Reconciled |
| 41 | §8 Environments and route groups | §14, §38.2 | P0 | M | route tests | Planned |
| 42 | §8 Route table (MUST routes) | §38.1 | P2–P5 | M | per route | Planned |
| 43 | §8 Route table (S/F routes) | §38.3, §64 | slack | S/F | scope-guard | Planned/Excluded |
| 44 | §8 Navigation model, environment switcher, `next` redirect | §22.2–22.4, §34.3 | P1/P2 | M | AUTH-2/5 | Planned (adds `/account`, R-14) |
| 45 | §9 Visual identity, imagery, logo | §40.3, §44 | P0–P7 | M | human review | Planned |
| 46 | §9 Design tokens | §40.1, R-27 | P0 | M | X15 contrast test | Planned (two token pairs restricted) |
| 47 | §9 States and patterns | §40.4 | P0–P7 | M | T17/T18 | Planned |
| 48 | §9 Component inventory (24) | §39.2 | P0–P5 | M | page tests | Planned |
| 49 | §9 Responsive strategy | §41 | P7 | M | T18 | Planned |
| 50 | §9 Motion principles + reduced motion | §43 | P2/P7 | M | manual + a11y | Planned (cut candidate) |
| 51 | §9 Accessibility targets | §42 | P7 | M | T18 axe | Planned |
| 52 | §10 Stack decisions | §11, §12 | P0 | M | build passes | Planned |
| 53 | §10 Real/simulated/mocked table | §2.2 | P0 | M | chips | Planned |
| 54 | §10 System architecture + critical-path sequence | §3, §15, §23.3 | P1–P2 | M | T2–T4 | Planned |
| 55 | §10 Database schema (all tables) | §16 (03a) | P1 | M | schema tests | Planned (additive deltas §16.0) |
| 56 | §10 ER diagram | §16.7 | P1 | M | FK tests | Planned |
| 57 | §10 Business rules 1–10 | §18, §19, §23.6 | P1 | M | T1–T4, T11, T13 | Planned |
| 58 | §10 Late payment/refund failure/reconciliation table | §18.5, §18.6, §24 | P1/P2 | M | T3, T10, reconcile test | Planned |
| 59 | §10 Credential issuance, rotation, offline design constraints | §25.1, §25.5, §63 | P2 | M | T8; rotation test | Planned (offline = design only) |
| 60 | §10 API specification (all rows) | §21 (04a) | P1–P5 | M | per-endpoint tests | Planned (adds begin-payment, attempts, jwks, mock/pay, seat leave/remove, R-14) |
| 61 | §10 Error shape and codes | §21.1 | P1 | M | handler tests | Planned |
| 62 | §10 Authentication and authorization (three layers) | §20.5, §22 | P1 | M | T9 | Planned |
| 63 | §10 RLS summary | §20.3 (03c) | P1 | M | T9, grants test | Planned |
| 64 | §10 Service role usage | §15.1, R-20 | P1 | M | X8, grants test | Planned |
| 65 | §10 Door scope | §21.8, I-09 | P4 | M | T7, T9 #19 | Planned |
| 66 | §11 Edge case matrix: inventory and checkout | §28, §29, §32.5, T1–T6 | P1–P5 | M | per row mapped in §49 | Planned |
| 67 | §11 Edge case matrix: tickets and door | §31, §25.6, T7, T8, X13 | P4 | M | per row | Planned (offline rows Not built) |
| 68 | §11 Edge case matrix: organizer, platform, security | §36.6, §21.1, T9, T13, X6, X7 | P3 | M | per row | Planned |
| 69 | §11 Security requirements table | §58.6, §58.9, §58.11 | P7 | M | X5, X8, headers check | Planned |
| 70 | §12 Seed strategy, flags, volume, images | §45 (07a) | P1/P2/P7 | M | T15, A1–A16 | Planned |
| 71 | §12 Event catalog (16 events, 26 tiers) | §45.2 | P1 | M | A7 literal copy of BP table | Planned (verified arithmetic) |
| 72 | §12 Ask demo queries and expected results | §33.8, §45.7 A12 | P6 | M | ASK-I1…I3, T14 | Planned |
| 73 | §12 Demo accounts | §45.3, §46 | P1 | M | A13, AUTH-2 | Planned (+ Luca ticket, R-28) |
| 74 | §12 Reset command | §47 | P7 | M | SEED-2…4 | Planned |
| 75 | §12 Scenario 1 | §59.1 | P2/P5/P7 | M | T16 | Planned |
| 76 | §12 Scenario 2 | §59.2 | P3/P7 | M | T16 | Planned |
| 77 | §12 Scenario 3 | §59.3 | P4/P7 | M | T16 | Planned (token source R-29) |
| 78 | §12 Tests T1–T18 | §49 (07b) | per BP | P0–P2 | as listed | Planned |
| 79 | §13 48-hour plan P0–P7 + buffer | §54 (08a) | all | M | phase gates §53 | Planned (critical evaluation: ~1.5× over serially) |
| 80 | §13 Scope control tiers | §2.1 | — | — | — | Planned |
| 81 | §13 Cut criteria | §57 | all | M | checkpoints | Planned (+ cut ladder) |
| 82 | §13 Roadmap, monetization, network effects | §63 | — | F | — | Excluded |
| 83 | §13 Risks | §6 (01), §54.1 | — | — | — | Planned |
| 84 | §13 Assumptions to validate (fee, EUR, holds, tokens, door network, model latency, brand, demo flags, seed economics) | §7 (01), R-05, R-19, R-26 | — | — | `ask:live`, rehearsals | Planned (unvalidated by design) |
| 85 | §13 Final checklist | §60 (08b) | P7 | M | each item with evidence | Planned |
| 86 | Revision summary items 1–12 | R-01…R-34 | — | — | — | Reconciled where conflicting |

**Blueprint conflicts reconciled (summary):** R-01 transfer · R-02 role model / signup role / access codes · R-03 failed order vs payment · R-04 late payment vs terminal states · R-05 hold durations · R-06 EPS · R-07 offline · R-08 missing "processing" trigger · R-09 cron cadence/verb · R-10/R-34 calendar-anchored queries and weekend boundary · R-11 refund vs sold count · R-12 check-in model gaps · R-13 webhook crash window · R-30 sales-window rule · R-31 entry window · R-32 free tickets · R-33 flagship flag.

---

## E. Decisions (ALL RESOLVED — see `00-final-decisions.md`, which supersedes the "default" column below)

| # | Decision | Default if you say nothing |
|---|---|---|
| R-01 | Transfer (S7) excluded | Excluded |
| R-05 | Demo hold shortens Crew holds only | Crew only |
| R-06 | Wording "prototype by EPS", no "runs on the EPS engine" | As stated |
| R-09 | Per-minute jobs via Vercel Pro **or** Hobby + `pg_cron` + lazy expiry | `pg_cron` + lazy expiry |
| R-11 | Refunds do not restock | No restock |
| R-16 | Hide unbuilt nav destinations | Hidden |
| R-26 | Ask model `claude-opus-5-5` (effort low); permission to drop to `claude-haiku-5-5` if p95 > 2.5 s | Opus 5.5, no downgrade |
| OQ-A | CSV export limited to owner/manager (viewers can list) | Owner/manager only |
| §59.0 | Demo hold length (90 s per BP vs 120–150 s for safer rehearsals) | 90 s, rehearse first |

---

## F. Files of this plan

`plan/01-overview-and-register.md` · `02-foundation.md` · `03a-database-schema.md` · `03b-database-functions.md` · `03c-rls-security.md` · `04a-api-endpoints.md` · `04b-auth-payments-tokens.md` · `05a-features-core.md` · `05b-features-pillars.md` · `05c-features-studio.md` · `06-frontend-design.md` · `07a-seed-data.md` · `07b-testing.md` · `08a-schedule.md` · `08b-deploy-demo.md` · `09-optional-and-roadmap.md` · `10-traceability-and-audit.md`
