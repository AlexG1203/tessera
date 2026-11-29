# TESSERA — IMPLEMENTATION PLAN
## PART III-A — Database schema and migrations (sections 16–17)

> Conventions: `uuid` PKs with `default gen_random_uuid()`; money = `integer` cents + `currency char(3) default 'EUR'`; every timestamp is `timestamptz`; every table has `created_at timestamptz not null default app_now()`; enumerations are **`text` + `CHECK`** (not Postgres enums — easier to evolve in a 48 h build) **[TD]**. Every table has **RLS enabled at creation** (deny-by-default); policies are added in migration 0015 (§20).
> `app_now()` replaces `now()` everywhere (defaults, functions) so tests and the seed can control time (§18.1). A migration lint test greps `supabase/migrations` and fails on a bare `now()` outside `app_now()` itself.
> `—` in a cell = not applicable. FK actions default to `ON DELETE RESTRICT` unless stated.

---

## 16. Database schema

### 16.0 Deltas versus the blueprint schema (all additive; see R-15, R-12, R-17)

| # | Delta | Table.column | Reason |
|---|---|---|---|
| 1 | `faq jsonb not null default '[]'` | events | F2 requires FAQ; BP has no column |
| 2 | `search_text text` (+ trigger) | events | "trigram search on title **and artists**" (BP L195) needs a searchable composite |
| 3 | `published_at timestamptz` | events | "newest" ordering; audit |
| 4 | nullable-while-draft columns + `events_publishable_shape` check | events | "lenient draft validation" (BP L751) |
| 5 | `code text not null unique` | tickets | "search by ticket code" (BP L669), QR text fallback (BP L456) |
| 6 | `hold_item_id uuid unique`, `note text`, `paid_at`, `updated_at` | orders | `confirm` must find its item; `late_confirmed` note (BP L634) |
| 7 | `attempt_no int`, `failure_code text`, `updated_at` | payments | R-03 retry attempts |
| 8 | reason `duplicate_payment`; `needs_manual bool`; `updated_at` | refunds | R-04; BP L636 "flagged for manual handling" |
| 9 | unique in-flight index on `(payment_id, reason) where status <> 'succeeded'` | refunds | stronger than BP `(order_id, reason)`: one refund per payment per reason |
| 10 | `ticket_id` nullable; `detail text` | check_ins | R-12 (invalid tokens have no ticket; "expired" needs a detail) |
| 11 | `idempotency_key text` + unique `(host_id, idempotency_key)` | crew_plans | duplicate-submit protection for plan creation |
| 12 | `seat_no int`; `released_reason`; `consumed_at` | crew_seats / inventory_hold_items | display order; auditability |
| 13 | `email text` | profiles | Studio/CSV need buyer email without service-role table reads |
| 14 | `organization_id uuid null` | venues | wizard-created venues belong to an org |
| 15 | `result text`, `payload_summary jsonb` | webhook_events | observability of idempotent processing |
| 16 | `app_settings(key,value)` | new | `environment` guard for `app_now()` override and `demo_reset()` |
| 17 | `created_by`/`updated_at` columns where useful | various | minimal |

### 16.1 Identity and organizations

#### `profiles` — who someone is (never what they may do)
| Column | Type | Null | Default | Constraint |
|---|---|---|---|---|
| id | uuid | no | — | **PK**, FK → `auth.users(id)` ON DELETE CASCADE |
| display_name | text | no | — | `length(btrim(display_name)) between 1 and 80` |
| email | text | yes | — | lower-cased copy of `auth.users.email` |
| city | text | yes | — | |
| preferences | jsonb | no | `'{}'` | |
| is_platform_admin | boolean | no | `false` | **writable only by service role** (column privilege, see §20) |
| created_at / updated_at | timestamptz | no | `app_now()` | |

Trigger `on_auth_user_created` (AFTER INSERT on `auth.users`, SECURITY DEFINER): inserts the profile with `display_name = coalesce(raw_user_meta_data->>'display_name', split_part(email,'@',1))`.
Indexes: PK only. **There is no `role` column** (R-02).

#### `organizations`
| Column | Type | Null | Default | Constraint |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| name | text | no | — | length 2–80 |
| slug | text | no | — | **unique**; `slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'` |
| description | text | yes | — | |
| logo_url | text | yes | — | |
| status | text | no | `'active'` | `in ('active','suspended')` |

#### `organization_members`
PK `(organization_id, user_id)`; `organization_id` FK → organizations ON DELETE CASCADE; `user_id` FK → profiles ON DELETE CASCADE; `role text not null check (role in ('owner','manager','viewer'))`; index `(user_id)`.

#### `event_staff`
PK `(event_id, user_id)`; `event_id` FK → events ON DELETE CASCADE; `user_id` FK → profiles ON DELETE CASCADE; `role text not null check (role in ('scanner','lead'))`; index `(user_id)`. (Created in migration 0003 after `events`.)

### 16.2 Catalog

#### `venues`
| Column | Type | Null | Default | Constraint |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| organization_id | uuid | yes | — | FK → organizations ON DELETE SET NULL (delta 14) |
| name | text | no | — | |
| city | text | no | — | index `(city)` |
| country | char(2) | no | `'RO'` | |
| address | text | yes | — | |
| lat, lng | numeric(9,6) | yes | — | `lat between -90 and 90`, `lng between -180 and 180` |
| capacity | integer | no | — | **`capacity > 0`** |

Trigger `venues_capacity_guard` (BEFORE UPDATE OF capacity): raises `venue_capacity_below_events` if the new capacity is below `max(events.capacity)` of non-draft events at the venue.

#### `performers`
`id`, `name text not null` (**unique**), `kind text not null check (kind in ('artist','speaker','team','other'))`, `tags text[] not null default '{}'`, `image_url`, `bio`. Index: GIN `(tags)`. Covers speakers and teams so no category is assumed (BP L562).

#### `events`
| Column | Type | Null | Default | Constraint |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| organization_id | uuid | no | — | FK → organizations |
| venue_id | uuid | **yes (draft only)** | — | FK → venues |
| slug | text | no | — | **unique**; `~ '^[a-z0-9]+(-[a-z0-9]+)*$'`; immutable once published (trigger) |
| title | text | no | — | length 3–120 |
| summary | text | yes | — | ≤ 240 chars |
| description | text | yes | — | |
| category | text | **yes (draft only)** | — | `in ('festival','concert','club','conference','sports','culture')` |
| tags | text[] | no | `'{}'` | each tag lower-case kebab; GIN index |
| cover_url | text | yes | — | missing → deterministic color-field fallback (BP L388, L760) |
| starts_at, ends_at | timestamptz | **yes (draft only)** | — | `ends_at > starts_at` |
| doors_at | timestamptz | yes | — | `doors_at <= starts_at` |
| sales_start_at, sales_end_at | timestamptz | **yes (draft only)** | — | `sales_start_at < sales_end_at`; `sales_end_at <= ends_at` (R-30) |
| status | text | no | `'draft'` | `in ('draft','published','cancelled','completed')` |
| capacity | integer | **yes (draft only)** | — | `> 0` |
| age_min | integer | yes | — | `between 0 and 99` |
| max_tickets_per_order | integer | no | 8 | `between 1 and 20` |
| refund_policy | text | no | `'until_7_days_before'` | `in ('none','until_7_days_before','until_start')` |
| faq | jsonb | no | `'[]'` | array of `{q,a}` (≤ 8) |
| search_text | text | yes | — | maintained by trigger: `unaccent(lower(title ‖ ' ' ‖ performer names ‖ ' ' ‖ tags ‖ ' ' ‖ venue city))` |
| version | integer | no | 1 | bumped by trigger on every UPDATE (optimistic concurrency) |
| published_at, cancelled_at | timestamptz | yes | — | |
| is_featured | boolean | no | false | flagship hero flag (R-33); service-role-only column |
| updated_at | timestamptz | no | `app_now()` | |

```sql
alter table events add constraint events_publishable_shape check (
  status = 'draft' or (venue_id is not null and category is not null and summary is not null
    and starts_at is not null and ends_at is not null
    and sales_start_at is not null and sales_end_at is not null and capacity is not null));
```
Indexes: `(status, starts_at)`; GIN `(tags)`; GIN trigram `(search_text gin_trgm_ops)`; `(organization_id)`; `(venue_id)`; unique `(slug)`.
Triggers: `events_bump_version` (version+1, updated_at), `events_guard` (status changes only when `current_setting('app.publishing')='on'` or the session role is `service_role`; blocks edits to `slug`, `organization_id` after publish; blocks `venue_id` change after sales begin; see §18.9), `events_refresh_search_text`.

#### `event_performers`
PK `(event_id, performer_id)`; both FKs ON DELETE CASCADE (event) / RESTRICT (performer); `role text` (e.g., "Headliner", "Speaker"); `slot_start timestamptz`; `headliner boolean not null default false`. Trigger refreshes `events.search_text`.

#### `ticket_types`
| Column | Type | Null | Default | Constraint |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| event_id | uuid | no | — | FK → events ON DELETE CASCADE (draft deletion only; non-draft blocked by FK from `order_items`/holds) |
| name | text | no | — | length 2–60 |
| description | text | yes | — | |
| price_cents | integer | no | — | **`>= 0`** (BP); wizard/publish require **`> 0`** (R-32) |
| currency | char(3) | no | `'EUR'` | `= 'EUR'` |
| quantity_total | integer | no | — | `>= 0` |
| quantity_sold | integer | no | 0 | **`check (quantity_sold between 0 and quantity_total)`** |
| per_order_max | integer | no | 8 | `>= 1` |
| sale_start_at, sale_end_at | timestamptz | yes | — | null = follow the event window; `sale_start_at < sale_end_at` |
| is_active | boolean | no | true | |
| sort | integer | no | 0 | |

Index `(event_id, sort)`. Trigger `ticket_types_guard` (§18.9): capacity sum `<= least(events.capacity, venues.capacity)` using `SELECT … FROM events WHERE id = … FOR NO KEY UPDATE` (never `FOR UPDATE`: avoids deadlock with FK key-share locks taken by holds); price immutable once any hold/order/ticket references the tier; `quantity_total >= quantity_sold`; DELETE forbidden if any hold item/order item references it.

#### `promo_codes` (SHOULD S1 — table created now, logic later)
`id`, `event_id` FK, `code text not null`, `kind check in ('percent','amount')`, `value integer > 0` (percent ≤ 100), `max_uses integer`, `used_count integer not null default 0`, `valid_from`, `valid_to`, `is_active bool default true`; **unique `(event_id, lower(code))`**; `check (used_count <= max_uses)` when `max_uses is not null`. Created empty so `orders.promo_code_id` FK exists.

### 16.3 Inventory

#### `inventory_holds` (header)
| Column | Type | Null | Default | Constraint |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| event_id | uuid | no | — | FK → events |
| user_id | uuid | no | — | FK → profiles (the buyer, or the plan host) |
| crew_plan_id | uuid | yes | — | FK → crew_plans **DEFERRABLE INITIALLY DEFERRED** (circular with `crew_plans.hold_id`) |
| expires_at | timestamptz | no | — | |
| status | text | no | `'active'` | `in ('active','partially_consumed','consumed','released','expired')` — derived by `_refresh_hold_status` |

Indexes: partial `(expires_at) where status in ('active','partially_consumed')`; `(user_id, event_id) where crew_plan_id is null and status in ('active','partially_consumed')`. Header only; quantities live in items (BP L566).

#### `inventory_hold_items`
| Column | Type | Null | Default | Constraint |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| hold_id | uuid | no | — | FK → inventory_holds ON DELETE CASCADE |
| ticket_type_id | uuid | no | — | FK → ticket_types |
| crew_seat_id | uuid | yes | — | FK → crew_seats **DEFERRABLE INITIALLY DEFERRED** |
| quantity | integer | no | — | `> 0` |
| status | text | no | `'active'` | `in ('active','consumed','released')` |
| protected_until | timestamptz | yes | — | set by `begin_payment` (R-08) |
| released_reason | text | yes | — | `in ('expired','user','tier_deactivated','plan_cancelled','seat_removed')` |
| consumed_at | timestamptz | yes | — | |

Indexes: **partial `(ticket_type_id) where status = 'active'`** (availability sums); `(hold_id)`; unique `(crew_seat_id) where crew_seat_id is not null`. A single-buyer hold has one item of N tickets; a Crew hold has one item of quantity 1 per seat (BP L567). Allowed status edges: `active→consumed`, `active→released`, and **`released→consumed` only in the late-payment re-reserve path** (§18.5).

### 16.4 Crew Plans

#### `crew_plans`
| Column | Type | Null | Default | Constraint |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| event_id | uuid | no | — | FK → events |
| host_id | uuid | no | — | FK → profiles |
| name | text | no | `'My crew'` | length 1–60 |
| status | text | no | `'open'` | `in ('open','completed','partially_completed','expired','cancelled')` |
| hold_id | uuid | no | — | FK → inventory_holds **DEFERRABLE INITIALLY DEFERRED**; **unique** (one hold per plan) |
| expires_at | timestamptz | no | — | kept equal to `inventory_holds.expires_at` while `open` (invariant I-14) |
| extended | boolean | no | false | at most one extension |
| idempotency_key | text | yes | — | unique `(host_id, idempotency_key) where idempotency_key is not null` |

Index `(event_id)`, `(host_id)`.

#### `crew_seats`
| Column | Type | Null | Default | Constraint |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| plan_id | uuid | no | — | FK → crew_plans ON DELETE CASCADE; index |
| seat_no | integer | no | — | unique `(plan_id, seat_no)`; host = 1 |
| ticket_type_id | uuid | no | — | FK → ticket_types |
| user_id | uuid | yes | — | FK → profiles |
| display_name | text | yes | — | snapshot at claim (so members see names without reading profiles) |
| status | text | no | `'invited'` | `in ('invited','claimed','paying','paid','payment_failed','released','removed','declined')` |
| hold_item_id | uuid | no | — | FK → inventory_hold_items **DEFERRABLE INITIALLY DEFERRED**; **unique** |
| order_id | uuid | yes | — | FK → orders |
| paying_since | timestamptz | yes | — | set by `begin_payment` |

**Partial unique `(plan_id, user_id) where user_id is not null and status in ('claimed','paying','paid','payment_failed')`** — one live seat per user per plan (BP L725).

### 16.5 Commerce

#### `orders`
| Column | Type | Null | Default | Constraint |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| user_id | uuid | no | — | FK → profiles |
| event_id | uuid | no | — | FK → events |
| status | text | no | `'pending'` | `in ('pending','paid','failed','expired','refund_required','refunded','partially_refunded','cancelled')` |
| subtotal_cents, fee_cents | integer | no | — | `>= 0` |
| discount_cents | integer | no | 0 | `>= 0` |
| total_cents | integer | no | — | **`check (total_cents = subtotal_cents + fee_cents - discount_cents)`**, `> 0` (R-32) |
| currency | char(3) | no | `'EUR'` | |
| promo_code_id | uuid | yes | — | FK → promo_codes |
| source | text | yes | — | referral code (S4) |
| hold_id | uuid | no | — | FK → inventory_holds |
| hold_item_id | uuid | no | — | FK → inventory_hold_items; **unique** (one order per item) |
| crew_seat_id | uuid | yes | — | FK → crew_seats |
| idempotency_key | text | no | — | **unique `(user_id, idempotency_key)`** |
| note | text | yes | — | `late_confirmed`, `late_payment_no_stock` |
| paid_at | timestamptz | yes | — | |
| updated_at | timestamptz | no | `app_now()` | |

Indexes: `(user_id, created_at desc)`; `(event_id, status)`; `(hold_id)`.

#### `order_items`
`id`, `order_id` FK ON DELETE CASCADE, `ticket_type_id` FK, `quantity integer check (quantity > 0)`, `unit_price_cents integer not null`, `unit_fee_cents integer not null` (price snapshot — BP L713). Index `(order_id)`. Prototype: exactly one row per order (R-17).

#### `payments`
| Column | Type | Null | Default | Constraint |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| order_id | uuid | no | — | FK → orders; index |
| attempt_no | integer | no | 1 | unique `(order_id, attempt_no)` |
| provider | text | no | — | `in ('stripe','mock')` |
| provider_ref | text | yes | — | **unique `(provider, provider_ref)`** (nulls allowed until the PaymentIntent exists) |
| status | text | no | `'requires_payment'` | `in ('requires_payment','processing','succeeded','failed','refunded')` |
| amount_cents | integer | no | — | `> 0` |
| failure_code | text | yes | — | |
| started_at | timestamptz | yes | — | set when `processing` begins |
| updated_at | timestamptz | no | `app_now()` | |

#### `refunds`
| Column | Type | Null | Default | Constraint |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| order_id, payment_id | uuid | no | — | FKs |
| amount_cents | integer | no | — | `> 0` |
| reason | text | no | — | `in ('late_payment_no_stock','event_cancelled','requested','duplicate_payment')` |
| status | text | no | `'queued'` | `in ('queued','processing','succeeded','failed')` |
| attempts | integer | no | 0 | |
| last_error | text | yes | — | |
| next_attempt_at | timestamptz | yes | — | |
| provider_ref | text | yes | — | |
| needs_manual | boolean | no | false | |
| updated_at | timestamptz | no | `app_now()` | |

Indexes: `(status, next_attempt_at)`; **unique `(payment_id, reason) where status <> 'succeeded'`**.

#### `webhook_events`
**PK `(provider, event_id)`**; `type text`, `received_at timestamptz default app_now()`, `processed_at timestamptz null`, `result text`, `error text`, `payload_summary jsonb` (ids and amounts only; **no card or personal data**).

### 16.6 Tickets, entry, audit

#### `tickets`
| Column | Type | Null | Default | Constraint |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| order_item_id | uuid | no | — | FK → order_items |
| event_id | uuid | no | — | FK → events |
| ticket_type_id | uuid | no | — | FK → ticket_types |
| owner_id | uuid | no | — | FK → profiles |
| status | text | no | `'valid'` | `in ('valid','used','refunded','cancelled')` |
| credential_version | integer | no | 1 | bumped on refund/cancel (and future transfer) |
| attendee_name | text | no | — | snapshot of the buyer's display name |
| code | text | no | — | **unique**, `^TSR-[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}$` |
| seq | integer | no | 1 | **unique `(order_item_id, seq)`** — database-level guarantee that a webhook replay can never issue a second set of tickets (invariant I-02) |
| issued_at | timestamptz | no | `app_now()` | |

Indexes: `(owner_id)`, `(event_id, status)`, `(order_item_id)`, trigram on `unaccent(lower(attendee_name))` (Door name lookup).

#### `check_ins`
| Column | Type | Null | Default | Constraint |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| ticket_id | uuid | **yes** | — | FK → tickets; null for malformed/forged tokens (R-12) |
| event_id | uuid | no | — | FK → events — **always the scanner's event** |
| scanned_by | uuid | no | — | FK → profiles |
| gate | text | no | `'Main'` | length ≤ 20 |
| method | text | no | `'scan'` | `in ('scan','manual')` |
| result | text | no | — | `in ('entered','duplicate','invalid','refunded','wrong_event')` |
| detail | text | yes | — | `expired`, `bad_signature`, `malformed`, `unknown_kid`, `ticket_not_found`, `stale_credential`, `outside_entry_window`, `event_not_open` |
| reason | text | yes | — | **`check (method <> 'manual' or length(btrim(reason)) >= 3)`** |
| scanned_at | timestamptz | no | `app_now()` | |

**`create unique index check_ins_one_entry on check_ins (ticket_id) where result = 'entered';`** Indexes: `(event_id, scanned_at desc)`, `(ticket_id)`.

#### `audit_log` (append-only)
`id uuid`, `actor_id uuid null` (null = system), `action text not null`, `entity text not null`, `entity_id uuid null`, `metadata jsonb not null default '{}'`, `at timestamptz default app_now()`. Indexes `(entity, entity_id)`, `(at desc)`. Trigger `audit_log_immutable` (BEFORE UPDATE OR DELETE OR TRUNCATE) raises unless `app_env() in ('local','demo') and current_setting('app.allow_audit_reset', true) = 'on'` (set only inside `demo_reset()`). Privileges: `REVOKE ALL … FROM anon, authenticated`; `GRANT INSERT, SELECT TO service_role`.
Audited actions (BP L776, plus plan additions): `refund.queued`, `refund.succeeded`, `refund.manual_required`, `event.cancelled`, `event.published`, `event.dates_changed`, `checkin.manual`, `export.attendees`, `crew.plan_cancelled`, `payment.amount_mismatch`, `membership.*` (reserved, none created in prototype).

#### `app_settings`
`key text pk`, `value text not null`. Rows: `environment ∈ {'local','demo','production'}` (set by the deployment runbook; production must be `'production'`). Service-only.

### 16.7 Relationships (summary of FKs)

`profiles 1—n organization_members n—1 organizations 1—n events n—1 venues`; `events 1—n ticket_types`; `events n—n performers` via `event_performers`; `events 1—n event_staff n—1 profiles`; `inventory_holds 1—n inventory_hold_items n—1 ticket_types`; `crew_plans 1—1 inventory_holds`; `crew_plans 1—n crew_seats 1—1 inventory_hold_items`; `orders n—1 inventory_hold_items (unique)`, `orders 1—n payments 1—n refunds`; `orders 1—n order_items 1—n tickets`; `tickets 1—n check_ins`. (Matches BP ER diagram L585–614.)

---

## 17. Migration sequence

Files live in `supabase/migrations/` named `YYYYMMDDHHMMSS_NNNN_name.sql` (the CLI orders by the timestamp prefix; the `NNNN` makes order human-readable). **Never edit an applied migration — add a new one.**

| # | File (suffix) | Introduces | Depends on | Verification (run after applying; all in `tests/integration/schema.test.ts`) |
|---|---|---|---|---|
| 0001 | `extensions_helpers` | extensions `pgcrypto`, `pg_trgm`, `unaccent`; `app_settings`; `app_env()`, `app_now()`, `fee_cents()`, `short_name()`, `gen_ticket_code()`, `set_updated_at()`; `alter default privileges … revoke execute on functions from public, anon, authenticated` | — | `select app_now()`; `fee_cents(2800)=152`; `short_name('Maya Rusu')='Maya R.'`; ticket code regex |
| 0002 | `identity` | `profiles` (+ `on_auth_user_created` trigger), `organizations`, `organization_members`; helper `is_org_member(org, roles[])` (SECURITY DEFINER, STABLE) | 0001 | insert `auth.users` row ⇒ profile exists; unique slug enforced |
| 0003 | `catalog` | `venues`, `performers`, `events` (+ shape/date checks, triggers `bump_version`, `search_text`), `event_performers`, `ticket_types` (+ `quantity_sold` check), `promo_codes`, `event_staff`; helpers `is_event_org_member(event, roles[])`, `is_event_staff(event, roles[])`; `events_guard`, `ticket_types_guard`, `venues_capacity_guard` | 0002 | each CHECK rejects a violating insert (table-driven test); draft with nulls accepted, published with nulls rejected |
| 0004 | `inventory_crew` | `inventory_holds`, `inventory_hold_items`, `crew_plans`, `crew_seats` incl. **deferrable circular FKs** and partial uniques; `tier_held()` | 0003 | circular insert in one transaction succeeds; stand-alone insert of plan without hold fails at commit; partial unique `(plan_id,user_id)` rejects second live seat |
| 0005 | `commerce` | `orders`, `order_items`, `payments`, `refunds`, `webhook_events`; `crew_seats.order_id` FK | 0004 | `total = subtotal + fee − discount` check; unique `(user_id, idempotency_key)`; unique `(hold_item_id)`; refund unique-in-flight index |
| 0006 | `tickets_entry_audit` | `tickets`, `check_ins`, `audit_log` + immutability trigger | 0005 | second `entered` row for one ticket → `23505`; manual check-in without reason → `23514`; `update audit_log` raises |
| 0007 | `fn_reserve_release` | `_lock_tier`, `_check_can_reserve`, `reserve_inventory`, `release_hold`, `_close_hold`, `_refresh_hold_status`, `expire_holds`, `expire_if_due`, `get_availability(event)` | 0006 | **T1** (50 concurrent holds / 10 seats) |
| 0008 | `fn_orders` | `_create_order_for_item`, `create_order`, `begin_payment`, `create_payment_attempt`, `set_payment_provider_ref`, `fail_order` | 0007 | **T4** (idempotency), order totals test |
| 0009 | `fn_payment_events` | `apply_payment_event`, `_on_payment_succeeded/_failed/_processing`, `_issue_tickets`, refund queueing | 0008 | **T2**, **T3**, order/payment/ticket state tests |
| 0010 | `fn_refunds` | `request_refund`, `claim_refunds`, `record_refund_result`, `list_stale_payments` | 0009 | **T10** |
| 0011 | `fn_crew` | `_refresh_plan_status`, `create_crew_plan`, `claim_seat`, `create_seat_order`, `extend_crew_plan`, `cancel_crew_plan`, `decline_seat`, `remove_seat` | 0010 | **T5**, **T6** |
| 0012 | `fn_door` | `check_in`, `record_invalid_scan`, `door_lookup`, `door_occupancy` | 0011 | **T7** |
| 0013 | `fn_studio` | `publish_event`, `set_ticket_type_active`, `studio_overview`, `studio_attendees`, `studio_recent_orders`, `studio_refund_alerts`; storage bucket `event-images` (public read, 5 MB, jpeg/png/webp) | 0012 | **T13** (SQL side of the checklist) |
| 0014 | `demo_reset` | `demo_reset()` (guarded by `app_env()`), `seed_assertions()` helper views | 0013 | `demo_reset()` raises when `environment='production'` |
| 0015 | `rls_and_grants` | `REVOKE` table privileges; targeted `GRANT`s; **all policies** (§20); `GRANT EXECUTE` for RLS helper functions to `anon, authenticated` and for every definer function to `service_role` only | 0014 | **T9**; `security-grants.test.ts` (no definer function callable through PostgREST with a user JWT); `select tablename from pg_tables where schemaname='public' and not rowsecurity` returns zero rows |
| 0016 | `search_indexes` *(optional split)* | trigram/GIN indexes if not already created | 0003 | `explain` uses the GIN index on a 5 k-row table |

**Numbering vs. application order (important).** The Supabase CLI applies files in **timestamp order**, which is the order the agent *creates* them. The `NNNN` numbers in the table are **logical IDs** used for cross-references; the real file name is `<timestamp>_<logical-name>.sql` (e.g., `20261130101500_fn_crew.sql`), and the timestamp reflects **when the phase builds it**. This is safe because each function migration depends only on tables (all created by logical 0001–0006 in P0/P1), and grants to `service_role` inside its own file. **Build phase per logical migration:** 0001–0002 in **P0** · 0003–0010, 0014, 0015 in **P1** · `search_events` (logical 0013a) in **P2** · 0013 studio in **P3** · 0012 door in **P4** · 0011 crew in **P5**. Consequently the RLS migration (0015) is created in P1 and **covers all tables**; function-level grants for functions built later live in those functions' own migrations, and `security-grants.test.ts` is re-run at the end of every phase. `0014 demo_reset` also adds `invariant_violations()` (§52) and the seed helper views.

**Clean build from zero (local):** `npm run db:start` → `npm run db:reset` (drops and re-applies 0001–0016) → `npm run db:types` → `npm run seed` → `npm run test:int`.
**Cloud:** `npx supabase login` → `npx supabase link --project-ref <ref>` → `npm run db:push` → insert `app_settings('environment','demo')` once (SQL editor) → enable `pg_cron` and run `supabase/manual/cron.sql` (R-09) → `npm run seed` against the cloud DB URL.
**Phase mapping:** 0001–0006 in P0/P1 (H1–H3); 0007–0012 + 0015 in P1 (H3–H7); 0013 in P3; 0014 in P1 end (needed by seed).

### 17.1 Rules for writing migrations (for the coding agent)

1. One concern per file; idempotent guards (`create … if not exists`) are **not** used for tables (fail loudly instead).
2. Every function: `language plpgsql`, `security definer`, `set search_path = public, extensions, pg_temp`, schema-qualified object names inside dynamic parts, and an explicit `revoke all on function … from public; grant execute on function … to service_role;`.
3. Raise errors only through the `app_error(code, sqlstate, detail)` helper (defined in 0001) so messages are machine codes: `raise exception '%', 'sold_out' using errcode = 'TS409', detail = '3'`.
4. No bare `now()`; use `app_now()`.
5. After writing a migration run `npm run db:reset && npm run db:types && npm run typecheck` before moving on.

Next: **`03b-database-functions.md`** — sections 18 (database functions with SQL) and 19 (transactions and locking).
