# TESSERA — IMPLEMENTATION PLAN
## PART III-E — Authentication, payments, refunds, credentials (sections 22–25)

---

## 22. Authentication

### 22.1 Supabase clients (`src/lib/supabase/*`)

| File | Client | Key | Where it may run | Purpose |
|---|---|---|---|---|
| `browser.ts` | `createBrowserClient(url, anon)` | publishable/anon | client components | re-authentication modal (`signInWithPassword`), nothing else; **never used for data reads/writes** except Storage signed upload |
| `server.ts` | `createServerClient(url, anon, { cookies })` (async `cookies()` from `next/headers`) | publishable/anon + user JWT cookie | server components, route handlers, server actions | **RLS-scoped** reads/writes; `supabase.auth.getUser()` for identity |
| `admin.ts` | `createClient(url, serviceKey, { auth:{persistSession:false,autoRefreshToken:false} })` with `import "server-only"` | service role | route handlers, scripts, cron only | `.rpc()` of definer functions; token/webhook/cron work |
| `proxy-session.ts` | helper used by `proxy.ts` | anon | proxy only | `updateSession(request)`: build a server client over `request/response` cookies, call `supabase.auth.getUser()` to refresh, return the response with refreshed cookies (the canonical `@supabase/ssr` pattern) |

**Rule:** identity is always `await supabase.auth.getUser()` (validates the JWT with the Auth server). Never trust `getSession()` on the server. Cookies: httpOnly, `Secure` in production, `SameSite=Lax` (library defaults) — BP L686, L775.

### 22.2 Registration, login, logout (server actions — the only server actions in the app, R-20)

| Action | Input (Zod) | Behaviour |
|---|---|---|
| `registerAction` | `{ display_name (2–60), email, password (8–72), next? }` | rate limit (IP) → `supabase.auth.signUp({ email, password, options:{ data:{ display_name } } })`; with confirmations **disabled** (demo, BP L484) a session is returned → redirect to `safeNext ?? /`. Creates an **attendee identity only** (no organization, no staff; R-02). Trigger `on_auth_user_created` creates `profiles(id, display_name, email)`. Duplicate email → neutral message "Check your email or sign in" (no enumeration beyond Supabase's own response) |
| `loginAction` | `{ email, password, next? }` | rate limit → `signInWithPassword` → compute destination (`resolveDestination(user.id, safeNext)`, §20.5) → `redirect()`. Failure → field-less banner "Email or password is incorrect" |
| `logoutAction` | — | `signOut()` → redirect `/` |

`resolveDestination` queries (service client): `organization_members where user_id` and `event_staff where user_id`. Rules (R-02): `next` valid → `next` (explicit intent wins, e.g., resuming a purchase) **unless** the user came from `/login` with no `next`; else memberships → `/studio`; else exactly one staff assignment → `/door/<eventId>`; else `/`. The account menu lists every environment the user can enter (Tessera; Studio per org; Door per event) so multi-role users can switch (BP L376).

`safeNext(next)`: must start with a single `/`, not `//`, no backslash, no scheme, ≤ 300 chars; else `null`.

### 22.3 Gates

| Layer | Implementation | Refuses |
|---|---|---|
| `proxy.ts` | session refresh; paths `/account/**`, `/studio/**`, `/door/**`, `/events/*/checkout` without a user → `307 /login?next=…` | unauthenticated access to protected areas |
| Server layouts | `(studio)/layout.tsx`: `requireStudioAccess()` → membership list; none ⇒ `notFound()` (do not reveal the area); `(door)/layout.tsx`/`door/[eventId]/page.tsx`: `requireEventStaff(eventId)`; others ⇒ `notFound()` | users without membership/assignment |
| Route handlers | §20.5 helpers | per-resource checks |
| RLS | §20.3 | handler bugs |

### 22.4 Auth-related UX requirements (BP edge matrix)

| Scenario (BP) | Implementation |
|---|---|
| Unauthenticated user starts to buy (L718) | On the event page the tier selection is kept in **URL state** (`?tier=<id>&qty=2`). "Continue" for a signed-out user navigates to `/login?next=/events/<slug>?tier=<id>&qty=2`; after login the page restores the selection and **creates the hold then** ("Sign in to hold your tickets"). A hold is never created for anonymous users |
| Session expires mid-checkout (L719) | `apiFetch()` wrapper: on `401 unauthenticated` it opens the `ReauthDialog` (modal; `signInWithPassword` through the browser client), then **retries the original request with the same `Idempotency-Key`**. The hold is `user_id`-bound and survives re-login |
| Browser Back during checkout (L720) | Checkout state is keyed by `hold_id` in the URL (`?hold=<id>`), idempotency key in `sessionStorage[hold_id]`; going back to the event page and returning reuses the same hold and key |
| Open-redirect (security) | `safeNext` on every redirect parameter, including post-claim return `?claim=<seat>` |

### 22.5 Demo identities

Seven identities from BP L832–840 are created by `scripts/seed/users.ts` with the **admin API** (`auth.admin.createUser({ email, password, email_confirm:true, user_metadata:{display_name} })`) then memberships/staff rows via SQL (§45–46). The platform admin has `is_platform_admin = true` and a random 32-byte password nobody knows. Seed refuses to run unless `APP_ENV ∈ {local, demo}` and `app_env() ≠ 'production'`.

---

## 23. Payments and webhooks

### 23.1 `PaymentProvider` interface (`src/lib/payments/provider.ts`)

```ts
export type ProviderName = "stripe" | "mock";

export interface CreatePaymentInput {
  paymentId: string; orderId: string; amountCents: number; currency: "EUR";
  idempotencyKey: string;                    // "pi:<paymentId>"
  metadata: { payment_id: string; order_id: string; user_id: string; event_id: string };
}
export interface CreatePaymentResult {
  providerRef: string;                       // Stripe PaymentIntent id, or "mock_pi_<uuid>"
  client: { kind: "stripe"; clientSecret: string } | { kind: "mock"; paymentId: string };
}
export interface PaymentProvider {
  readonly name: ProviderName;
  createPayment(i: CreatePaymentInput): Promise<CreatePaymentResult>;
  retrieveClient(providerRef: string): Promise<CreatePaymentResult["client"]>; // replays: fetch secret again, never stored
  cancelPayment(providerRef: string): Promise<void>;                            // best-effort, errors swallowed by caller
  retrieveStatus(providerRef: string): Promise<"requires_payment" | "processing" | "succeeded" | "failed" | "canceled">;
  refund(i: { paymentRef: string; amountCents: number; idempotencyKey: string; reason: string }):
        Promise<{ ok: true; providerRef: string; pending: boolean } | { ok: false; error: string; retryable: boolean }>;
}
```
`lib/payments/index.ts`: `getProvider(name)`; **the provider is always the one recorded on the `payments` row** (`payment.provider`), never the current env var — so a flag flip mid-demo cannot orphan payments. New payments use `env.PAYMENT_PROVIDER`. `APP_ENV=production` + `mock` is rejected at env parse (§13.3).

### 23.2 Stripe implementation (`lib/payments/stripe.ts`, `import "server-only"`)

- Client: `new Stripe(env.STRIPE_SECRET_KEY, { apiVersion: "<pin the version shown in your Stripe dashboard at P2>", maxNetworkRetries: 2 })`.
- `createPayment`: `stripe.paymentIntents.create({ amount, currency:"eur", automatic_payment_methods:{ enabled:true, allow_redirects:"never" }, metadata, description:"Tessera order <orderId>" }, { idempotencyKey })`. `allow_redirects:"never"` keeps the demo to cards (no redirect flows) **[TD]**; the **`amount` always comes from the database row**, never the request.
- `retrieveClient`: `paymentIntents.retrieve(ref)` → `client_secret` (if the PI is already `succeeded|canceled` the handler returns the order state instead of a secret).
- `cancelPayment`: `paymentIntents.cancel(ref)` (used when a new attempt supersedes an old one, and when an order expires with an open PI).
- `refund`: `stripe.refunds.create({ payment_intent: ref, amount, reason: "requested_by_customer", metadata:{ refund_reason } }, { idempotencyKey })`. Mapping: `status: "succeeded"` → `ok, pending:false`; `"pending"`/`"requires_action"` → `ok, pending:true`; `StripeConnectionError|StripeRateLimitError|5xx` → `{ok:false, retryable:true}`; `charge_already_refunded` → treated as success; other `StripeInvalidRequestError` → `{ok:false, retryable:false}` (flag after attempts).
- Card data **never** touches our servers: the checkout page uses Stripe Elements (`<PaymentElement>`), `loadStripe(NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY)`.

### 23.3 Checkout client sequence (single buyer and Crew seat share it)

1. Page loads with `?hold=<id>` (or `?plan=&seat=`); server component verifies ownership and fetches `server_now`/`expires_at`; if expired → expired state with "Choose tickets again".
2. Client `POST /api/orders` (or the seat endpoint) with `Idempotency-Key` → `{ order, payment, client }`. Fee-inclusive **total comes from the response** (the page may pre-render an estimate from public prices but replaces it with the server numbers; BP L624, L713).
3. Stripe mode: mount `<Elements stripe options={{ clientSecret }}>` + `<PaymentElement/>`. Mock mode: render the `MockCardForm` (card number field + "Mock payments" chip; special numbers listed under the form in demo mode).
4. User presses **Pay**: client → `POST /api/orders/:id/begin-payment {payment_id}`. If it returns 409 `hold_expired` ⇒ show expired state and **do not** call Stripe. Otherwise → `stripe.confirmPayment({ elements, redirect:"if_required", confirmParams:{ return_url: ${SITE}/account/orders/${orderId} } })` (mock: `POST /api/mock/pay`).
5. On `paymentIntent.status ∈ {succeeded, processing}` or any unknown outcome (network drop) → `router.push("/account/orders/<id>")` (the **confirming** page); **the browser outcome is not trusted** — the webhook is the source of truth (BP L708).
6. On `error` from `confirmPayment` (card declined): show the inline message, call `POST /api/orders/:id/attempts` (new key) **only when the user presses "Try another card"**, remount Elements with the new secret.
7. The order page polls `GET /api/orders/:id` (§21 #7) until a terminal `ui_state`.

### 23.4 Webhook processing contract

`POST /api/webhooks/stripe` → raw body → signature check → normalise → `apply_payment_event` (§18.5) → HTTP 200/500. Properties verified by tests:
- **Idempotent** (`webhook_events` PK; `processed_at` set inside the same transaction as the business effect).
- **Order-independent:** `succeeded → failed → succeeded` and `failed → succeeded` sequences end in exactly one ticket set (decision table, §18.5).
- **Atomic:** if the handler is killed after the `webhook_events` insert but before commit, nothing persists and Stripe's retry works.
- **Unknown payment** → 500 (Stripe retries up to 3 days) — reconcile covers permanent gaps.
- **Local development:** `npm run stripe:listen` prints a signing secret → `STRIPE_WEBHOOK_SECRET`; `stripe trigger payment_intent.succeeded` is used only for connectivity (it won't match a payment row → exercised negative case); full flow uses the checkout UI with `4242 4242 4242 4242`.
- **Deployed:** Stripe Dashboard → Developers → Webhooks → endpoint `${SITE}/api/webhooks/stripe`, events `payment_intent.succeeded|payment_failed|canceled|processing` + refund events (VERIFY names), copy the signing secret into Vercel env.

### 23.5 Mock provider (`lib/payments/mock.ts`)

Used when `PAYMENT_PROVIDER=mock`; shows the permanent chip "Mock payments — no card is charged" (BP L790, L959).
- `createPayment` → `{ providerRef: "mock_pi_<uuid>", client:{ kind:"mock", paymentId } }`.
- `POST /api/mock/pay { payment_id, card, outcome? }` (§21 #11): validates ownership, derives outcome from the card number (`4242…`→success, `4000 0000 0000 0002`→declined, `…9995`→insufficient funds; any other→declined), responds `202`, then applies events through the **same SQL path**: `apply_payment_event('mock', 'mock_evt_<uuid>', 'payment_processing', ref, …)`, wait `MOCK_DELAY_MS` (default 1,200 ms; `0` in tests), then `payment_succeeded|payment_failed`. The delayed second step runs in `after()` (Next) with a **fallback scheduler row-free design**: if the server instance dies, the order stays `processing`; `reconcile` for `provider='mock'` finalises by re-applying `payment_succeeded` when `started_at < now − 30 s` and the card outcome was success (outcome stored in `payments.failure_code`-adjacent `mock_outcome` is **not** stored — instead the mock reconcile simply marks such payments `failed('mock_interrupted')`). This keeps mock behaviour honest and deterministic **[TD]**.
- `refund` → immediate `{ok:true, providerRef:"mock_re_<uuid>", pending:false}` unless env `MOCK_REFUND_FAIL=1` (used by the T10 integration test via a parameter, not an env, in code).
- `retrieveStatus` → derived from the `payments` row.
- Tests T2/T3/T4/T6 run with `provider='mock'` through the same `apply_payment_event`, so the **transactional layer is tested identically for both providers**.

### 23.6 Fees and totals (R-19) — `lib/domain/pricing.ts`

```ts
export const FEE_PERCENT = 4, FEE_FIXED_CENTS = 40;
export const feeCents = (priceCents: number) => Math.floor((priceCents * FEE_PERCENT + 50) / 100) + FEE_FIXED_CENTS; // half-up
export const allInCents = (p: number) => p + feeCents(p);        // 2800 → 2952
export function lineTotals(unitPrice: number, qty: number, discount = 0) {
  const subtotal = unitPrice * qty, fees = feeCents(unitPrice) * qty;
  return { subtotal, fees, discount, total: subtotal + fees - discount };
}
```
SQL `fee_cents()` is the same formula (§18.1); unit test **T11** asserts equality for every integer price 1…100,000 against the SQL function (via a batched `select fee_cents(g) from generate_series`), plus the blueprint examples (28.00 → 29.52).

**Catalog face prices are derived from the blueprint's all-in prices** (`face = (all_in − 0.40) / 1.04`, all results are whole euros, so no rounding ambiguity exists in the seed): 12.88→12.00 · 14.96→14.00 · 16.00→15.00 · 19.12→18.00 · 23.28→22.00 · 26.40→25.00 · 29.52→28.00 · 31.60→30.00 · 36.80→35.00 · 39.92→38.00 · 42.00→40.00 · 47.20→45.00 · 57.60→55.00 · 78.40→75.00 · 88.80→85.00 · 94.00→90.00 · 125.20→120.00 · 187.60→180.00 · 270.80→260.00. The seed stores **face** in `ticket_types.price_cents` and a seed assertion recomputes every all-in value from the BP table (§45.2).

---

## 24. Refunds and reconciliation

### 24.1 Refund lifecycle (BP L572, L636–637, R-04, R-11, R-24)

```
trigger ─► refunds.queued (attempts 0, next_attempt_at = now)
   late_payment_no_stock   created by _on_payment_succeeded  (order → refund_required)
   duplicate_payment       created by _on_payment_succeeded  (order unchanged)
   event_cancelled / requested   created by request_refund() (S5 / seed only)
claim_refunds() ─► processing (attempts+1) ─► provider.refund()
   success            → succeeded ─► payment refunded; order refunded (full) ; tickets refunded/cancelled (already revoked at queue time); audit
   pending            → stays processing; webhook refund_succeeded/failed finalises
   failure (retryable)→ failed, last_error, next_attempt_at = now + backoff(1,5,30 min, then 60 min)
   attempts ≥ 10      → needs_manual = true; audit refund.manual_required; order stays refund_required (never silently refunded)
```
- **Studio banner (BP L636):** `studio_refund_alerts` returns refunds with `needs_manual=true` for the organization's events; `/studio` and the event manager show "N refunds need manual handling" (Warning style, text + icon, linking to the order id list). The banner has no action buttons in the prototype (manual handling is outside the app).
- **Buyer-facing copy:** order page `ui_state=refund_in_progress` uses the exact BP sentence; once `refunded`: "Your refund of €X was issued. Banks can take 5–10 days to show it." **[TD]** wording.
- **No refund-request UI** (R-24): the wallet ticket page displays the event's refund policy sentence and the line "Refund requests are not available in this prototype."

### 24.2 Retry job (`/api/internal/retry-refunds`)

```ts
const batch = await rpc("claim_refunds", { p_limit: 20, p_max_attempts: env.REFUND_MAX_ATTEMPTS });
for (const r of batch) {
  const provider = getProvider(r.provider);                    // the provider that took the payment
  const res = await provider.refund({ paymentRef: r.payment_ref, amountCents: r.amount_cents, idempotencyKey: `refund:${r.id}`, reason: r.reason })
    .catch(e => ({ ok: false as const, error: String(e), retryable: true }));
  await rpc("record_refund_result", { p_refund: r.id, p_ok: res.ok, p_provider_ref: res.ok ? res.providerRef : null,
                                      p_error: res.ok ? null : res.error, p_pending: res.ok ? res.pending : false });
}
```
`SKIP LOCKED` in `claim_refunds` makes concurrent cron invocations safe; a `processing` refund older than 10 minutes is re-claimed (crash recovery); Stripe's idempotency key prevents double refunds. **T10 test:** provider stub fails 3 times ⇒ backoff timestamps 1/5/30 min (with `app.now_override`), order remains `refund_required`; 4th succeeds ⇒ order `refunded`; with failures continuing to attempt 10 ⇒ `needs_manual`, banner data present, order never `refunded`.

### 24.3 Reconciliation (`/api/internal/reconcile`, BP L638)

Not production monitoring (BP says so; disclose in the README). Algorithm: `list_stale_pending_payments(15)` → for each, `provider.retrieveStatus(ref)`: `succeeded` → `apply_payment_event('stripe', 'reconcile:'+ref+':succeeded', 'payment_succeeded', ref, paymentId, amount)`; `canceled|failed` → `payment_failed`; `requires_payment|processing` → leave. Because it **reuses the webhook function**, reconciliation inherits idempotency (a later real webhook becomes a no-op: `payment.status` already `succeeded`). Mock payments: finalize `processing` > 30 s as `failed('mock_interrupted')` **[TD]**. Returns counts; also callable on demand with `curl -H "Authorization: Bearer $CRON_SECRET" -X POST …/reconcile`; included in `npm run jobs:tick`.

---

## 25. Ticket credentials — Living Ticket (pillar 7.2)

### 25.1 Key management (`lib/tokens/keys.ts`, `import "server-only"`)

- **Generate:** `npm run keys:generate` (`scripts/gen-qr-keys.ts`):
```ts
import { generateKeyPair, exportPKCS8, exportSPKI } from "jose";
const { publicKey, privateKey } = await generateKeyPair("EdDSA", { crv: "Ed25519", extractable: true });
const pkcs8 = await exportPKCS8(privateKey), spki = await exportSPKI(publicKey);
console.log(`QR_SIGNING_KID=k1\nQR_SIGNING_PRIVATE_KEY_B64=${Buffer.from(pkcs8).toString("base64")}`);
console.log(`QR_PUBLIC_KEYS_JSON=${JSON.stringify([{ kid: "k1", spki_b64: Buffer.from(spki).toString("base64"), not_after: null }])}`);
```
- **Load:** `importPKCS8(pem, "EdDSA")` once per process (cached). Public keys: `importSPKI(pem, "EdDSA")` map by `kid`.
- **Rotation (BP L643):** generate `k2`; deploy with `QR_SIGNING_KID=k2` + `QR_PUBLIC_KEYS_JSON=[k1 (not_after = rotation+24h), k2]`; after 24 h remove k1. Tokens live 60 s, so the 24 h overlap is conservative (it matches the blueprint's rule). Tests: token signed with k1 verifies while k1 listed; fails after `not_after`.
- **Separate key pair per environment.** The private key is **never** logged, never in `NEXT_PUBLIC_*`, never returned by any route; `sign.ts` is protected by `import "server-only"` and an ESLint restricted-import rule. Scripts that sign (`demo-tokens.ts`) run on the developer machine only.

### 25.2 Token format

JWT (JWS compact), `alg: "EdDSA"`.

| Part | Content |
|---|---|
| Header | `{ "alg":"EdDSA", "typ":"JWT", "kid":"k1" }` |
| Claims (BP) | `tid` (ticket uuid) · `eid` (event uuid) · `ver` (`credential_version`) · `iat` (issue time, **server** clock) · `exp` = `iat + 60` |
| Claims (added [TD]) | `iss: "tessera"`, `aud: "tessera-door"` (reject tokens minted for other purposes) |
| Never included | holder name, email, tier, price — the Door looks these up server-side |

```ts
export async function mintTicketToken(c: { ticketId: string; eventId: string; ver: number }) {
  const iat = Math.floor(Date.now() / 1000), exp = iat + env.QR_TOKEN_TTL_SECONDS;     // 60
  const token = await new SignJWT({ tid: c.ticketId, eid: c.eventId, ver: c.ver })
    .setProtectedHeader({ alg: "EdDSA", typ: "JWT", kid: env.QR_SIGNING_KID })
    .setIssuer("tessera").setAudience("tessera-door").setIssuedAt(iat).setExpirationTime(exp)
    .sign(await signingKey());
  return { token, issuedAt: iat, expiresAt: exp, serverNow: Date.now() };
}
```

### 25.3 Verification (`lib/tokens/verify.ts`) — **before any database read** (BP L733)

```ts
export async function verifyTicketToken(token: string): Promise<
  | { ok: true; claims: { tid: string; eid: string; ver: number; iat: number; exp: number } }
  | { ok: false; reason: "malformed" | "bad_signature" | "expired" | "unknown_kid" }> {
  // 1) cheap structural checks: 3 segments, length ≤ 2048, header decodes, alg === "EdDSA" (reject "none"/HS*), kid present
  // 2) key lookup by kid among non-expired public keys → unknown_kid
  // 3) jwtVerify(token, key, { algorithms:["EdDSA"], issuer:"tessera", audience:"tessera-door", clockTolerance: 0 })
  //    errors: JWTExpired → "expired"; JWSSignatureVerificationFailed/others → "bad_signature"; claim/shape errors → "malformed"
  // 4) zod-parse claims: tid, eid uuid; ver int ≥ 1; exp − iat ≤ 60 (rejects long-lived forged-by-key-holder tokens)
}
```
The Door accepts tokens up to **60 s** after `iat`; because the scanner decodes server-side with the server's clock, the **holder's phone clock is irrelevant** (BP L314).

### 25.4 Issuance endpoint and wallet refresh

`GET /api/tickets/:id/token` (§21 #20) mints only for the owner and only when `status='valid'`. Wallet client (`useTicketToken(ticketId)`):
- On mount: fetch → render QR; schedule next fetch at `refresh_after_seconds` (45 s) **from `server_now`**, with ±2 s jitter; countdown ring shows time to the next refresh and a thin "valid for" bar for the 60 s expiry.
- On tab hidden: pause timers; on visible: refresh immediately if `expires_at − now < 10 s`.
- On network failure: keep showing the current QR until `expires_at`, then **blur it with an overlay "Connect to refresh your code"** and show the text ticket code as the fallback; retry with exponential backoff (2, 4, 8 s, capped 15 s).
- On `409 ticket_not_valid`: replace the QR with the status panel (Used at HH:MM / Refunded / Cancelled).
- Rate limit 12/min/ticket leaves headroom for retries; 429 → wait for `Retry-After`.
- Reveal motion: 400 ms unmask (§43); `prefers-reduced-motion` → instant.

### 25.5 Revocation and status checks

| Event | Effect on credentials |
|---|---|
| Refund queued / event cancelled (S5) | ticket `status → refunded|cancelled`, `credential_version + 1` (§18.6); **token endpoint refuses new tokens; Door refuses existing ones immediately** (live status + version check) even though the JWT stays cryptographically valid ≤ 60 s |
| Ticket scanned | `status → used`; further scans = `duplicate` with first-scan data |
| Transfer (excluded, R-01) | would bump `credential_version`; **not built** |

Door check order (BP L316): signature → expiry → *(DB transaction)* ticket row lock → event match → status → version → entry window → insert `entered` under the partial unique index.

### 25.6 What the rotating QR does and does not do (copy for README, wallet footnote and demo script — BP L302–312)

| Threat | Stopped? | Honest explanation |
|---|---|---|
| Screenshot used > 60 s later | **Yes** | the token expired; the Door says "Code expired, ask the guest to refresh" |
| Screenshot used within 60 s by someone else | **Partially** | it works once; the unique-entry rule then flags the real holder at the door (duplicate with first-scan time). The first presenter wins — that is why staff also **see the holder's name** |
| Forged or edited QR | **Yes** | EdDSA signature check fails; the private key never leaves the server |
| Second entry with the same ticket | **Yes** | unique `entered` row per ticket; second scan shows first scan time/gate |
| Refunded/cancelled ticket | **Yes (online)** | live status and `credential_version` check |
| **Live screen share/relay within the window** | **No** | the token is valid for whoever shows it; the staff's name comparison is the only second factor |
| **Stolen unlocked phone / shared account** | **No** | no device binding (roadmap) |
| **Resale outside the platform** | **No** | transfer/resale controls are roadmap |
| **Offline Door** | not applicable | online-only; offline manifests have different limits (BP L335, L645) and are **not built** |

UI placement: a one-line footnote under every QR ("This code refreshes every 45 seconds and reduces screenshot reuse. Staff also check your name.") — never "fraud-proof".

### 25.7 Tests (T8 and neighbours)

| Test | Layer | Assertion |
|---|---|---|
| tampered payload (flip a claim byte) | unit | `bad_signature` |
| tampered signature | unit | `bad_signature` |
| `alg:none` / `HS256` token signed with the public key | unit | rejected (algorithm allow-list) |
| expired (`exp` in the past; also `iat = now−61`) | unit | `expired`; Door maps to "Code expired" |
| unknown `kid` | unit | `unknown_kid` |
| wrong audience / issuer | unit | rejected |
| wrong event | integration | scanner of event A scanning a valid B ticket ⇒ `wrong_event`, no holder data |
| wrong `ver` after refund | integration | `refunded` (status) and, for a still-`valid` ticket with a bumped version, `invalid/stale_credential` |
| key rotation overlap | unit | k1 verifies until `not_after` |
| token lifetime cap | unit | `exp − iat > 60` rejected |
| minting for a foreign/refunded ticket | integration | 404 / 409 |

Next: **PART IV — Product Implementation**, starting with `05a-features-core.md` (sections 26–31: F1–F6).
