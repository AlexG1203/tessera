# TESSERA — IMPLEMENTATION PLAN
## PART V — Frontend and Design (sections 38–44)

---

## 38. Route-by-route implementation

Legend: **SC** server component · **CC** client component · Access: Public / Signed-in / Org(any) / Org(w) = owner|manager / Staff. Every page file exports `metadata` (title "<page> — Tessera"), has a sibling `loading.tsx` (skeleton) and relies on the group `error.tsx` (banner + retry, never a raw error). Data is fetched in SC through `lib/db/*`; CC receive serialisable props.

### 38.1 MUST routes

| Route | Layout (group) | Access | Purpose / content | Server-side | Client-side | Responsive | Acceptance |
|---|---|---|---|---|---|---|---|
| `/` | `(public)` shell: NavBar + footer; mobile BottomTabs | Public | Home feed: hero `FeaturedCard`, `AskBar`, collection rails (§26) | featured + rails via `search_events`; `revalidate=30` | rail scroll, Ask submit, `AskBar` placeholder rotation | 1-col feed, horizontal rails on phone; 3-col grid ≥ 1024 | renders < 2 s seeded; ≥ 3 rails; axe clean |
| `/explore` | `(public)` | Public | Filterable grid (§26) | parse URL → `search_events`; cursor page | filter panel/sheet, URL sync, load more | FilterPanel → bottom Sheet < 768 | exact filter results (T-F1) |
| `/ask` | `(public)` | Public | Ask Tessera (§33.10) | `ask(q)` on first render; vocabulary | chips remove, example queries, re-ask | AskBar sticky on mobile | five BP queries (T14) |
| `/events/[slug]` | `(public)` | Public (purchase actions need sign-in) | Event page (§27) | event DTO + live availability; `notFound()` | tier selection, hold creation, plan dialog, 15 s availability refresh | sticky summary bar on mobile; right rail on desktop | Scenario 1 step 3 |
| `/events/[slug]/checkout` | `(account)` shell, minimal chrome (logo + timer + Back) | Signed-in (owner of hold/seat) | Checkout (§29, §32.2 D) | verify hold/seat ownership, totals preview, existing-order redirect | order creation, Stripe/mock form, begin-payment, redirect | summary collapsible on mobile; separate full screens (BP L445) | Scenario 1 step 6 |
| `/plans/[id]` | `(public)` shell | Link holder; actions need sign-in | Crew plan (§32.3) | `get_plan_view` initial | 3 s polling, claim/pay/extend/cancel, copy/share link | stacked seats + sticky action | CP-16 |
| `/login`, `/register` | `(public)` centered card, no tabs | Public (redirect away if signed in) | Auth (§34.1) | read `next`; demo panel in demo env | server-action forms, `useActionState` errors | single column | AUTH-1/2 |
| `/account` | `(account)` | Signed-in | Profile + environment switcher | memberships/staff | profile save | | AUTH-2 |
| `/account/tickets` | `(account)` | Owner | Wallet list (§30) | tickets via RLS | tabs, offline metadata cache (stretch) | cards 1-col phone | Scenario 1 step 8 |
| `/account/tickets/[id]` | `(account)`, full-screen on mobile | Owner | Ticket + QR (§30) | ticket row (RLS) | `useTicketToken`, countdown, brightness hint | max QR size on phone | QR rotates ~45 s |
| `/account/orders/[id]` | `(account)` | Owner (or org member via Studio) | Order status/confirming (§29, §21 #7) | order + `ui_state` | polling, retry attempt, copy | | single-buyer variation |
| `/studio` | `(studio)` | Org(any) | Overview (§35) | `studio_overview`… | chart, switchers | desktop-first; sidebar drawer < 1024; read-only on phone | Scenario 2 steps 1–2 |
| `/studio/events` | `(studio)` | Org(any) | Event list with state badges (§36.5) | list | filter by status, "New event" (writers) | table → cards < 768 | |
| `/studio/events/new` | `(studio)` | Org(w) | Creates draft → redirect to wizard | create draft | — | | Scenario 2 step 3 |
| `/studio/events/[id]` | `(studio)` | Org(any); edit Org(w) | Event manager + wizard in draft (§36) | event, tiers, performers, version | wizard, autosave, tier table, tabs | wizard Stepper collapses to "Step n of 7" | Scenario 2 steps 3–8 |
| `/door/[eventId]` | `(door)` no chrome | Staff for event | Scanner (§31) | staff check, event, initial occupancy | scanner, lookup, results, manual entry | portrait, one-handed, result sheet full screen | Scenario 3 |
| `/api/*` | — | per endpoint | §21 | | | | |
| *(utility)* `/not-found`, `/error`, `/offline-ish` | — | | 404 page (editorial copy), error boundary banner | | | | |

### 38.2 Shells and layouts

| Group | Layout | Notes |
|---|---|---|
| `(public)` | `NavBar` (logo, **Explore, Ask**, Sign in / avatar menu) + `BottomTabs` on mobile (**Explore, Ask, Tickets, Profile**) + footer; `DemoBanner` strip at top in `APP_ENV≠production` ("Fictional events and data · Prototype") | Map link only when `FEATURE_MAP`; "Tickets" tab signed-out → login; tabs hide on scroll down (BP L423) |
| `(account)` | same shell; checkout variant: slim header with logo, hold timer slot, "Back" | |
| `(studio)` | `Sidebar` + top bar (org switcher, role chip, account menu); `DemoBanner`; view-only banner for viewers | `bg-studio-bg`, panels `bg-studio-panel border-studio-border`, density tighter (14 px base, 36 px row height) |
| `(door)` | no chrome; `DoorShell` fixed full height (`100dvh`), safe-area insets | dark-on-paper, large type; chips for demo flags |
| `(admin)` | **empty folder** | no route; present only to mirror BP structure — **do not create `/admin`** |

### 38.3 Optional / future routes (not built unless flagged)

| Route | Status | Flag |
|---|---|---|
| `/o/[slug]` (S2) | Should; build in buffer | `FEATURE_ORG_PAGE` |
| `/studio/analytics` (S6), `/studio/events/[id]/promo` (S1) | Should | `FEATURE_ANALYTICS`, `FEATURE_PROMO` |
| Map view toggle on `/explore` (S8) | Should | `FEATURE_MAP` |
| `/transfer/[token]` (S7) | **Excluded (R-01)** | none — route must not exist |
| `/admin` | **Future** | none — must not exist |
| Studio **Orders**, **Team** pages | Not in any tier of the route table | not built, not linked |

---

## 39. Component architecture

### 39.1 Build order (only what pages need)

| Wave | Phase | Components (and the first page that needs them) |
|---|---|---|
| W0 | P0 | `Button`, `Input`, `Label`, `Card`, `Badge`/`StatusBadge`, `Stepper`, `Logo`, `Icon`, `CoverImage`, `Money`, `Skeleton`, `ErrorBanner`, `EmptyState`, `Toast` (sonner), `DemoChip`, `DemoBanner`, `ConfigProvider` — deployed "styled page" (BP P0) |
| W1 | P2 | `NavBar`, `BottomTabs`, `EventCard`, `FeaturedCard`, `FilterPanel`, `Sheet`, `TicketTierCard`, `QuantityStepper`, `CheckoutSummary`, `HoldTimer`, `QRTicket`, `CountdownRing`, `AskBar` (compact) |
| W2 | P3 | `Sidebar`, `DataTable`, `KpiCard`, `SalesChart`, `PaceCard`, `Modal`, `ConfirmDialog`, wizard `Stepper` usage, form kit (react-hook-form + Zod) |
| W3 | P4 | `ScanResult`, `CameraScanner`, `PasteTokenField`, `OccupancyBar`, `LookupPanel`, `ManualEntryDialog` |
| W4 | P5 | `CrewPlanCard`, `SeatRow`, `InviteLink`, `CrewPlanDialog`, `usePolling` |
| W5 | P6 | `AskBar` (full), `FilterChip`, `AskResults`, reason line |

### 39.2 Component specifications (the 24 named in BP L421–440, plus support)

> Conventions: all components are typed with explicit prop interfaces; presentational ones are pure; none fetch data unless stated; all interactive elements have visible focus (2 px Lapis, offset 2), ≥ 44 px targets on touch, and accept `className` merging via `cn()`.

| Component | Props (key) | State | Events | Data | Variants | Responsive | Accessibility |
|---|---|---|---|---|---|---|---|
| **NavBar** | `user?`, `envs[]` (studio orgs/door events), `features` | menu open | sign out, switch env | session (RSC) | public / checkout (slim) | bar ≥ 1024; hides on scroll-down < 768 in favour of tabs | `<nav aria-label="Primary">`, active link `aria-current="page"`, menu button `aria-expanded` |
| **BottomTabs** | `active`, `signedIn` | hidden-on-scroll | navigate | — | — | < 768 only; safe-area padding | `role` nav, labels visible, 44 px |
| **Sidebar** | `items[]`, `collapsed`, `org`, `role` | collapsed, drawer open | toggle, switch org | memberships | studio | drawer < 1024 | landmark `aside`, keyboard shortcut hints (`g o` overview, `g e` events) announced in tooltip; focus trap in drawer |
| **EventCard** | `event: EventCardDTO`, `variant`, `reason?` | image loaded | click/open | DTO | standard / compact / featured | 1-col phone, 2 tablet, 3 desktop | whole-card link, title as link text, image `alt=""` (decorative) + text equivalents, badges not color-only |
| **FeaturedCard** | `event`, `priority` | — | open | DTO | — | full bleed on mobile; parallax ≤ 8 px (disabled with reduced motion) | heading level managed by prop |
| **AskBar** | `defaultValue`, `size`, `onSubmit`, `chips?`, `onRemoveChip` | input, submitting | submit, remove chip | — | compact / full | sticky on mobile | `role="search"`, label, chips as buttons "Remove filter: X" |
| **FilterPanel / FilterSheet** | `values`, `facets`, `onChange` | draft values on mobile | apply, clear | facets from server | desktop sidebar / mobile sheet | bottom Sheet < 768 | fieldset + legends, checkboxes labelled, result count live region |
| **TicketTierCard** | `tier`, `selectedQty`, `onSelect`, `disabledReason?` | hover/selected | change quantity | tier DTO | normal / sold-out / off-sale / selected | full width; sticky bar on mobile | `aria-describedby` for remaining count; disabled reason as text |
| **QuantityStepper** | `value`, `min`, `max`, `onChange`, `label` | long-press timer | inc/dec/hold | — | — | 44 px buttons | `role="spinbutton"`-equivalent via `aria-valuenow/min/max`, announces value changes (`aria-live=polite`), long-press repeats at 150 ms after 400 ms |
| **CheckoutSummary** | `lines[]`, `fee`, `discount?`, `total`, `collapsible` | open | toggle | server totals | single / seat | collapsible on mobile | totals in a `dl`; total `aria-live=polite` when changing |
| **HoldTimer** | `expiresAt`, `serverNow`, `protectedUntil?`, `onExpire`, `label?` | remaining | expire | server time | pill / inline | compact pill | `role="timer"`, announcements at 2:00/1:00/0:10, Warning color + icon under 2:00 |
| **CrewPlanCard** | `plan`, `seats`, `viewer`, `actions` | highlight diff | claim, pay, extend, cancel, copy | `PlanViewDTO` | page / dialog | stacked | seat list as `ul` with status text; live region announcements |
| **QRTicket** | `ticketId`, `status`, `holder`, `code` | token, countdown, stale | refresh | `/token` | active / stale / not-valid | full screen on mobile | `role="img"` `aria-label` with code; text code visible; countdown not announced per second |
| **CountdownRing** | `secondsLeft`, `total` | — | — | — | — | — | decorative `aria-hidden`; text alternative adjacent |
| **StatusBadge** | `kind` (`order|ticket|event|plan|seat|payment|refund`), `status` | — | — | — | per status color+icon+label | — | color never the only cue (icon + text); pill radius 999 |
| **DataTable** | `columns`, `rows`, `sort`, `onSearch`, `rowActions`, `mobileCard` | sort/search/selection | sort, search, row action | rows | table / cards | **cards < 768** | `role="table"` semantics, sortable headers `aria-sort`, arrow-key row navigation, row focus ring |
| **KpiCard** | `label`, `value`, `delta?`, `hint?` | tween | — | numbers | — | 2-col tablet, 4-col desktop | label + value association; delta text "up 12%" not color-only |
| **SalesChart** | `series`, `target?`, `mode` | hover | tooltip | weekly series | revenue / tickets | horizontal scroll < 480 | chart wrapped with `role="img"` + `aria-label` + **data table fallback** (visually hidden `<table>`) |
| **Stepper** | `steps[]`, `current`, `canProceed`, `onStep` | — | step click | — | wizard / checkout | collapses to "Step n of 7" < 768 | `<ol>`, `aria-current="step"`, disabled future steps explained |
| **Modal** | `open`, `onOpenChange`, `title`, `description` | — | close | — | — | Sheet on mobile | focus trap, Esc closes, return focus, `aria-labelledby` |
| **Sheet** | same + `side` | — | — | — | bottom/side | bottom on mobile | same as Modal |
| **Toast** | via `sonner` wrapper `notify.success/error/info` | queue | dismiss | — | success/error/info | top-center mobile | `role="status"`/`alert` for errors, 6 s, hover pauses |
| **ConfirmDialog** | `title`, `body`, `confirmLabel`, `tone` | pending | confirm/cancel | — | destructive (outline → fill on confirm, BP L417) | Sheet on mobile | initial focus on Cancel for destructive |
| **ScanResult** | `result`, `detail`, `holder`, `tier`, `code`, `firstScan?`, `onDismiss` | — | dismiss, auto-dismiss (valid) | scan response | valid / duplicate / expired / invalid / refunded / wrong-event | **always full screen** | `aria-live="assertive"` text, icon + text + color, haptic/audio with mute |
| Support: `Money`, `DateText`, `Countdown`, `CoverImage`, `EmptyState`, `ErrorBanner`, `SkeletonCard`, `DemoChip`, `DemoBanner`, `Logo`, `Icon`, `usePolling`, `useServerClock`, `ConfigProvider`, `ReauthDialog` | | | | | | | |

### 39.3 Shared hooks

| Hook | Behaviour |
|---|---|
| `useServerClock(serverNow)` | stores `offset = serverNow − Date.now()` at receipt; `now()` returns corrected time; used by every countdown |
| `usePolling(fn, {intervalMs, whenHidden:false, backoff})` | runs `fn` immediately, then on interval; pauses when `document.hidden`; refetch on `visibilitychange`/`online`; exponential backoff after errors (3 s → 10 s → 30 s); AbortController per call; cleans up on unmount |
| `useIdempotencyKey(scope)` | `sessionStorage`-backed UUID per intent (hold id / plan seat) |
| `apiFetch(path, init)` | JSON helper: sets headers, parses the §21.1 error shape into `ApiError`, handles `401` via `ReauthDialog` retry (same key), handles `429` `Retry-After` |

---

## 40. Design system

### 40.1 Tokens as Tailwind v4 theme (`src/app/globals.css`)

```css
@import "tailwindcss";
@import "tw-animate-css";

@theme {
  /* Core palette (BP L396) */
  --color-ink: #14110F;
  --color-paper: #F6F2EA;
  --color-sand: #E9E1D2;
  --color-terracotta: #C23B1F;      /* primary */
  --color-lapis: #2D3DB4;           /* secondary, links, info */
  /* Semantic */
  --color-success: #1F7A4D;
  --color-warning: #9A6200;
  --color-danger:  #B42318;
  --color-info:    var(--color-lapis);
  /* Text */
  --color-text: var(--color-ink);
  --color-text-secondary: #5B544C;
  --color-text-disabled:  #9A9288;
  --color-on-primary: #FFFFFF;
  /* Studio surfaces (BP L399) */
  --color-studio-bg: #F4F5F7;
  --color-studio-panel: #FFFFFF;
  --color-studio-border: #E3E5E8;

  /* Typography */
  --font-display: var(--font-fraunces), ui-serif, Georgia, serif;
  --font-sans: var(--font-geist-sans), ui-sans-serif, system-ui, sans-serif;
  --font-mono: var(--font-geist-mono), ui-monospace, SFMono-Regular, monospace;
  --text-xs: 12px; --text-sm: 14px; --text-base: 16px; --text-lg: 18px;
  --text-xl: 22px; --text-2xl: 28px; --text-3xl: 36px; --text-4xl: 48px; --text-5xl: 64px;

  /* Spacing (4px base: 4,8,12,16,24,32,48,64,96) */
  --spacing: 4px;                    /* utilities p-1=4, p-2=8, p-3=12, p-4=16, p-6=24, p-8=32, p-12=48, p-16=64, p-24=96 */

  /* Radii */
  --radius-sm: 4px;                  /* inputs, chips */
  --radius-md: 8px;                  /* cards, modals */
  --radius-pill: 999px;              /* status pills ONLY */

  /* Elevation: borders first; ONE shadow token */
  --shadow-pop: 0 8px 24px rgba(20,17,15,0.12);

  /* Breakpoints (BP L407) */
  --breakpoint-xs: 480px;  --breakpoint-sm: 768px;  --breakpoint-lg: 1024px;  --breakpoint-xl: 1440px;

  /* Motion */
  --ease-out: cubic-bezier(0.22, 1, 0.36, 1);
  --duration-fast: 150ms; --duration-base: 200ms; --duration-slow: 250ms;
}

:root {                               /* shadcn variable bridge (restyled) */
  --background: var(--color-paper);   --foreground: var(--color-ink);
  --card: #FFFFFF;                    --card-foreground: var(--color-ink);
  --primary: var(--color-terracotta); --primary-foreground: #FFFFFF;
  --secondary: var(--color-sand);     --secondary-foreground: var(--color-ink);
  --muted: var(--color-sand);         --muted-foreground: var(--color-text-secondary);
  --accent: var(--color-sand);        --accent-foreground: var(--color-ink);
  --destructive: var(--color-danger); --border: var(--color-sand);
  --input: var(--color-sand);         --ring: var(--color-lapis);
  --radius: 8px;
}
[data-area="studio"] { --background: var(--color-studio-bg); --card: var(--color-studio-panel); --border: var(--color-studio-border); --input: var(--color-studio-border); }

@layer base {
  html { font-family: var(--font-sans); background: var(--background); color: var(--foreground); }
  body { font-size: var(--text-base); line-height: 1.5; font-weight: 400; }
  [data-area="studio"] body, [data-area="studio"] { font-size: var(--text-sm); }
  h1,h2,h3,.font-display { font-family: var(--font-display); line-height: 1.2; font-weight: 500; }
  :focus-visible { outline: 2px solid var(--color-lapis); outline-offset: 2px; }          /* BP L456 */
  .tabular { font-variant-numeric: tabular-nums; }
}
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { animation-duration: 0.001ms !important; animation-iteration-count: 1 !important; transition-duration: 0.001ms !important; scroll-behavior: auto !important; }
}
```
- Tailwind v3 fallback: the same values under `theme.extend` in `tailwind.config.ts`.
- **Dark mode is not implemented** (BP defines no dark palette; `color-scheme: light`).
- Contrast rules from R-27 are enforced by `tests/unit/contrast.test.ts` (recomputes approved pairs).

### 40.2 Fonts (`src/app/layout.tsx`)

```tsx
import { Fraunces, Geist, Geist_Mono } from "next/font/google";
const fraunces = Fraunces({ subsets: ["latin","latin-ext"], variable: "--font-fraunces", display: "swap", axes: ["opsz"] });
const geist = Geist({ subsets: ["latin","latin-ext"], variable: "--font-geist-sans", display: "swap" });
const geistMono = Geist_Mono({ subsets: ["latin"], variable: "--font-geist-mono", display: "swap" });
// <html lang="en" className={`${fraunces.variable} ${geist.variable} ${geistMono.variable}`}>
```
Weights 400/500/600 only. Fraunces for event titles, hero, big numbers, wordmark; Geist Sans for UI; Geist Mono for ticket ids/codes/prices in tables (`tabular-nums`). Latin-ext needed for Romanian diacritics in names/venues.

### 40.3 Component styling rules

| Element | Rule |
|---|---|
| **Buttons** | Primary: Terracotta fill + white text; hover `brightness(0.95)`; Secondary: 1 px Ink outline, transparent; Tertiary: text only underline-on-hover; **Destructive:** Danger outline → fills Danger only in the confirm step (BP L417). Height 44 (touch) / 36 (Studio dense); radius 4; focus ring per base layer |
| **Inputs** | 1 px Sand border (Studio border in Studio), radius 4, label above, helper/error text below linked by `aria-describedby`; error = Danger border + icon + text |
| **Cards** | White (consumer) on Paper with 1 px Sand border, radius 8, **no shadow**; elevation only for popovers/sheets (`--shadow-pop`) |
| **Status pills** | radius 999, 12 px/600, **icon + text**, fill/ink pairs: Success (white on `#1F7A4D`), Warning (white on `#9A6200`), Danger (white on `#B42318`), Info (white on Lapis), Neutral (Ink on Sand) — all ≥ 4.5:1 |
| **Links** | Lapis, underline on hover/focus |
| **Grid** | 12 columns, container max 1200 px, gutters 24 px desktop / 16 px mobile (4 columns), page padding 16/24/32 |
| **Icons** | Lucide via `<Icon>` wrapper: `strokeWidth={1.5}`, sizes 16/20/24; **no emoji anywhere** (lint rule: regex for emoji ranges in `src/**/*.tsx` copy, run in `npm run lint`) |
| **Logo** | wordmark "tessera" lowercase in Fraunces with the **"e" drawn as a small square tile** (SVG inline; the tile alone = app icon/favicon) |

### 40.4 State patterns (BP L411–417)

| State | Implementation |
|---|---|
| Loading | `Skeleton` shaped like final content (sand pulse 1.2 s, reduced-motion: static); a spinner only on the **Pay** button; nothing spins > 300 ms elsewhere (use skeleton after 300 ms delay, none before) |
| Empty | `EmptyState`: one sentence + one action button |
| Error | field-level inline; page-level `ErrorBanner` (icon, sentence, **Retry**); never an error code (the request id is shown in a "Details" disclosure for support) |
| Success | quiet confirmation: SVG check that **draws in** (stroke-dashoffset 250 ms) + next-step button |
| Disabled | `--color-text-disabled` with explanatory text (never silent) |

---

## 41. Responsive behavior

Breakpoints 480 / 768 / 1024 / 1440 (mobile-first CSS). Verified at **390, 768, 1280** in Playwright (T18).

| Area | 390 (phone) | 768 (tablet) | 1280 (desktop) |
|---|---|---|---|
| Discovery | 1-col feed, rails scroll horizontally, Ask bar sticky, filters in bottom sheet, BottomTabs | 2-col grid, sidebar-less filter sheet | 3-col grid, left filter panel |
| Event page | stacked; **sticky bottom summary bar**; tier cards full width | two columns (content / tiers) | content + sticky right ticket rail |
| Purchase | **separate full screens**: selection → checkout; sticky total bar; browser autofill/wallets via Stripe | single column centered | two-column checkout (summary right) |
| Wallet/QR | tap opens **full-screen ticket, max QR size** | centered card | centered card |
| Studio | **read-only monitoring**: overview + attendee list; edit routes show "Editing is available on desktop" | sidebar collapses to icon rail; tables scroll | full sidebar, dense tables |
| Door | portrait, one-handed, result sheet fills screen | same | centered column max 480 px |
| DataTable | **cards < 768** | table | table |
| Stepper | "Step 3 of 7" collapsed < 768 | full | full |
| SalesChart | horizontal scroll < 480 | fit | fit |

Technical rules: `min-h-dvh`, `env(safe-area-inset-*)` padding for tabs/door; no horizontal page scroll; images via `next/image` with explicit sizes; tap targets ≥ 44 px; text never below 14 px (12 px only for micro-labels with ≥ 4.5:1).

## 42. Accessibility (WCAG 2.2 AA where feasible — BP L454)

| Requirement | Implementation / test |
|---|---|
| Focus ring | 2 px Lapis, offset 2, global `:focus-visible`; never `outline: none` without replacement (lint grep) |
| Touch targets | ≥ 44 px (WCAG 2.2 target size minimum 24 px also satisfied); dense Studio controls keep 36 px with spacing ≥ 8 px **[TD]** (desktop pointer) |
| Keyboard | all flows operable: checkout, wizard, filters, Door lookup, plan page; skip link "Skip to content"; no keyboard traps except modal focus-trap with Esc |
| Forms | labels always visible; errors linked via `aria-describedby`; summary list at top of long forms with focus move on submit failure |
| Live regions | `aria-live="polite"`: result counts, plan roster changes, order status changes; `assertive`: scan results |
| Not color alone | status pills = icon + text; scan results = icon + text + color; chart has data-table fallback |
| QR | `role="img"` + `aria-label="Ticket code TSR-…"` + visible text code (assisted entry, BP L456) |
| Motion | `prefers-reduced-motion`: no parallax, no tween counters, instant reveals (§43) |
| Language & structure | `<html lang="en">`; one `h1` per page; landmarks (`header/nav/main/aside/footer`); headings in order |
| Images | decorative covers `alt=""`; informative images (portraits) have alt text |
| Auto-updating content | polling regions do not steal focus; "paused when hidden" |
| Timers | HoldTimer announces at 2:00/1:00/0:10 only; extension path exists for Crew plans; single-buyer timeout is a security/fairness constraint with the explicit explanation and one-click "Choose tickets again" (WCAG 2.2.1 exception documented) |
| Authentication (WCAG 3.3.8) | password fields allow paste and password managers; no cognitive tests |
| Automated | `@axe-core/playwright` scan on `/`, `/explore`, `/ask`, `/events/nocturne-warehouse-07`, `/login`, `/account/tickets`, `/studio`, `/door/<id>` → **no serious/critical** violations (T18) |
| Manual (P7, 20 min) | keyboard-only run of checkout and wizard; screen-reader smoke (NVDA/VoiceOver) on the event page and scan results |

## 43. Motion and interaction (BP L450–452)

Principles: motion **explains state change**, 150–250 ms, `ease-out` (`--ease-out`), **transforms and opacity only**, never decorative. All Framer Motion usage goes through `<MotionConfig reducedMotion="user">` plus a `useReducedMotion()` guard.

| Where | Motion | Spec |
|---|---|---|
| Tier selection | card **lifts 2 px** and the total **counts** to the new value | `y: -2`, 150 ms; number tween 200 ms (`useSpring` or manual rAF; instant when reduced) |
| Checkout progress | stepper marker slides | 200 ms |
| QR reveal | 400 ms unmask | clip-path/opacity wipe left→right (transform+opacity fallback); instant when reduced; **no flicker on refresh** (new QR cross-fades 150 ms) |
| Dashboard numbers | KPI/pace numbers tween on update | 250 ms |
| Success check | stroke draws in | 250 ms |
| Event card image | zoom 1.03 on hover | 200 ms, `transform: scale` |
| Featured parallax | ≤ 8 px | scroll-linked `y`, disabled when reduced |
| Plan roster change | row highlight flash | 250 ms background fade |
| Scan result | sheet slides up | 150 ms; haptic/audio optional |
| Not allowed | looping/ambient animation, shimmer on text, bouncing | — |

## 44. Visual quality standards (the "not a generic SaaS dashboard" gate)

**Consumer Tessera — spacious, editorial, image-led.** Generous whitespace (24–48 px section rhythm), large Fraunces titles, **full-bleed hero images** with grain preserved, restrained palette (Paper ground, Ink text, one Terracotta action color), no gradients, no glassmorphism, no purple/neon, cards flat with 1 px Sand borders, photography does the emotional work.
**Tessera Studio — serious tool.** Cool neutrals, dense 14 px type, 36 px rows, thin borders, tabular figures for money/counts, restrained color (status only), no illustration, no marketing copy.
**Tessera Door — operational.** Portrait full screen, huge result type (≥ 64 px primary), three colors only (green/red/amber) with icons, near-zero chrome.

**Imagery plan (R-21).** Default = **deterministic procedural cover** (`lib/domain/cover-fallback.ts`): hash(title) → one of 6 palettes from the tokens (terracotta/ink/lapis/sand/olive-success/sand-warning mixes), a large Fraunces initial or title fragment, subtle SVG noise (`feTurbulence`) for "grain", and a mosaic-tile motif echoing the logo; renders as inline SVG (no network). Real/generated photos are **optional** enhancements: ≤ 16 covers + ~20 portraits placed in Supabase Storage `event-images` (seed uploads from `scripts/seed/assets/` if present; absent files fall back automatically). Never use stock "smiling group" imagery; no AI-generated faces required (initials tiles for performers).

**Copy tone:** confident, warm, short sentences ("You're in."); no exclamation marks; no emoji; numbers formatted (€29.52, 1,200); dates "Sat 5 Dec · 22:00".

**Quality checklist (run at P7 before the polish gate):**
1. Every page has a real empty/loading/error state. 2. No raw ids/codes shown to users (ticket codes are intentional). 3. No layout shift on image/font load (`next/font`, explicit image sizes). 4. All money via `<Money>`; all dates via `<DateText>`. 5. Text selection/overflow checked with the longest seeded names ("Mercury Hall Presents: Ana Velis", "Velvet Basement Vol. 4 (completed)"). 6. Hover/focus/active/disabled states for every interactive component. 7. Lighthouse mobile performance ≥ 85 on `/` and an event page (BP L935). 8. Screenshots at 390/768/1280 reviewed side-by-side by a human (T18 gives snapshots; a person judges taste). 9. Demo chips visible when mock/rules/short-hold/door-open are active (BP L959).

Next: **PART VI — Data, Testing and Validation** — `07a-seed-data.md` (sections 45–47) and `07b-testing.md` (sections 48–53).
