# TESSERA — IMPLEMENTATION PLAN
## PART III-B — Database functions, transactions and locking (sections 18–19)

> SQL below is a **reference implementation**: names and structure are binding, syntax must be compiled and fixed against the real database (`npm run db:reset`). Where a function is described in a table only, the table is binding and the agent writes the SQL following the same patterns.
> All functions: `language plpgsql`, `security definer`, `set search_path = public, extensions, pg_temp`, `revoke all … from public, anon, authenticated; grant execute … to service_role` (R-20). They take an explicit `p_user` / `p_actor` that the **route handler took from the verified session**; no function reads `auth.uid()` (it is NULL under the service role).

---

## 19. Transactions and locking (read this first — every function below follows it)

### 19.1 Isolation and error model

- **Isolation: READ COMMITTED** (Postgres default, Supabase default) **[TD]**. Correctness comes from **explicit row locks** taken before reads that drive decisions, not from SERIALIZABLE retries. After a `FOR UPDATE` lock is granted, subsequent statements in the same function see the latest committed state.
- **Transaction boundary = one SQL function call = one `supabase.rpc()` call.** The TypeScript layer never opens a multi-call transaction; any "read then write" decision is inside the function.
- **External calls are never inside a transaction.** Sequence for payments: SQL (create order+payment) → provider call (create PaymentIntent) → SQL (`set_payment_provider_ref`). A crash between steps is repaired by idempotent replay (§23.2).
- **Errors:** `app_error(code, sqlstate, detail)` raises `RAISE EXCEPTION '<code>' USING ERRCODE='TSxxx', DETAIL=…`. SQLSTATE classes: `TS400` validation, `TS403` forbidden, `TS404` not found, `TS409` conflict, `TS422` unprocessable. The handler maps `SQLSTATE→HTTP status` and `MESSAGE→error.code`. Postgres-native errors seen by the handler: `23505` (unique) → 409, `23514` (check) → 422, `40P01` (deadlock) / `40001` → single automatic retry then 503.

### 19.2 Canonical lock order (deadlock prevention)

Every function that takes more than one lock **must** take them in this order. Within one level, take rows by ascending `id`.

| Level | Resource | Notes |
|---|---|---|
| L0 | `pg_advisory_xact_lock(hashtextextended(key,0))` | only for idempotency keys and per-user/event hold replacement; contended only by identical keys |
| **L1** | **`ticket_types` row(s)** `FOR UPDATE` | **Rule R1: any function that writes holds, hold items, seats, orders or payments for a hold, or changes `quantity_sold`, takes the hold's tier lock first.** A hold (single or Crew) always belongs to exactly **one tier**, so one lock covers it (R-23) |
| L2 | `crew_plans` row `FOR UPDATE` | seat/plan flows only |
| L3 | `inventory_hold_items` rows `FOR UPDATE` | |
| L4 | `crew_seats` rows `FOR UPDATE` | |
| L5 | `orders` row `FOR UPDATE` | |
| L6 | `payments` row `FOR UPDATE` | |
| L7 | `inventory_holds` header **updated last** by `_refresh_hold_status` (never locked early) | removes the header↔item cycle |
| — | `tickets` row `FOR UPDATE` (check-in only) | tickets are never locked together with L1–L7 |

**Resolution pattern:** a function that is called with a *leaf* id (payment ref, order id, seat id) first **resolves the parent ids with plain, unlocked SELECTs** (relationships are immutable: `payment.order_id`, `order.hold_item_id`, `item.ticket_type_id`, `seat.plan_id`), then takes locks in the canonical order, then **re-reads state under lock**. Never decide on the unlocked read.

**Exemptions:** `claim_seat`, `check_in`, `door_*`, `studio_*` reads, `get_availability` do not take L1 (they never change the effective-held set or `quantity_sold`). `claim_seat` takes L2→L4 only (and L1→L2 if its lazy-expiry step fires, which is consistent with the order).

**Proof obligation (test `tests/integration/lock-order.test.ts`):** 20 workers run a random mix of `reserve_inventory`, `create_order`, `begin_payment`, `apply_payment_event`, `expire_hold`, `claim_seat`, `cancel_crew_plan` for 10 s against a 5-seat tier; the test passes only if there are **zero** `40P01` errors, `quantity_sold + tier_held ≤ quantity_total` at every sample, and invariants I-01…I-06 hold at the end.

### 19.3 "Effective hold" definition (single source of truth)

An inventory hold item **counts against availability** iff `item.status = 'active' AND (hold.expires_at > app_now() OR item.protected_until > app_now())`. An item with `status='active'` that fails this test is **clock-expired but not yet swept**: every function treats it as **released** (and, where it is about to rely on it, releases it first, §18.5). This closes the window between `expires_at` and the next sweep, so lazy expiry and cron are equivalent and no payment can consume stock that others may already have reserved.

```sql
-- 0007
create or replace function tier_held(p_tier uuid) returns int language sql stable as $$
  select coalesce(sum(i.quantity), 0)::int
    from inventory_hold_items i join inventory_holds h on h.id = i.hold_id
   where i.ticket_type_id = p_tier and i.status = 'active'
     and (h.expires_at > app_now() or i.protected_until > app_now()) $$;
-- availability = quantity_total - quantity_sold - tier_held(tier)   (never negative in the UI: greatest(...,0))
```

### 19.4 Idempotency patterns

| Operation | Key | Mechanism | Replay result |
|---|---|---|---|
| Create order | `Idempotency-Key` header, scoped per user | L0 advisory lock on `(user,key)` + `unique(user_id, idempotency_key)` | existing order + latest payment, `replayed:true`; same key with a different hold item → `idempotency_key_reused` (409) |
| Payment attempt | key per attempt | L0 lock + `unique(order_id, idempotency_key)` on `payments` | existing attempt |
| Create Crew Plan | key per host | L0 lock + `unique(host_id, idempotency_key)` | existing plan |
| Webhook | `(provider, event_id)` | `webhook_events` PK; **processed only when `processed_at` is set** (R-13) | `{status:'duplicate'}` |
| Stripe PaymentIntent | `pi:<payment_id>` | Stripe `Idempotency-Key` header | same PI |
| Stripe refund | `refund:<refund_id>` | Stripe `Idempotency-Key` | same refund |
| Release hold / cancel plan / extend | natural | state check | no-op success when already in target state |
| Ticket issuance | `unique(order_item_id, seq)` | `ON CONFLICT DO NOTHING` | no second set (I-02) |

---

## 18. Database functions

### 18.0 Function catalogue

| Group | Functions (all `service_role` only unless marked) | Migration |
|---|---|---|
| Helpers | `app_env`, `app_now`, `app_error`, `fee_cents`, `short_name`, `gen_ticket_code`, `audit`, `tier_held`, `_lock_tiers`, `is_org_member`\*, `is_event_org_member`\*, `is_event_staff`\* (\* = also granted to `authenticated` for RLS, SECURITY DEFINER, STABLE) | 0001–0004 |
| Inventory | `get_availability`, `reserve_inventory`, `release_hold`, `expire_holds`, `expire_hold`, `expire_plan_if_due`, `expire_order_if_due`, `_release_item`, `_refresh_hold_status`, `set_ticket_type_active` | 0007, 0013 |
| Orders & payments | `create_order`, `_create_order_for_item`, `_order_payload`, `create_payment_attempt`, `set_payment_provider_ref`, `begin_payment`, `_mark_processing`, `fail_order`, `apply_payment_event`, `_on_payment_succeeded`, `_on_payment_failed`, `_on_payment_processing`, `_issue_tickets`, `list_stale_pending_payments` | 0008–0009 |
| Refunds | `request_refund`, `claim_refunds`, `record_refund_result`, `_finish_refund`, `_on_refund_event` | 0010 |
| Crew | `create_crew_plan`, `claim_seat`, `create_seat_order`, `extend_crew_plan`, `cancel_crew_plan`, `leave_seat`, `remove_seat`, `get_plan_view`, `_refresh_plan_status`, `_plan_payload` | 0011 |
| Door | `check_in`, `record_invalid_scan`, `door_lookup`, `door_occupancy` | 0012 |
| Studio | `publish_event`, `_publish_blockers`, `studio_overview`, `studio_recent_orders`, `studio_attendees`, `studio_refund_alerts` | 0013 |
| Demo / diagnostics | `demo_reset`, `invariant_violations()` (service-only; returns one row `(invariant, entity, entity_id, detail)` per violation of I-01, I-03, I-13, I-14, I-16, I-20 and hold/plan consistency; called by tests after every scenario and by `seed:assert`) | 0014 |
| Public read-only | `search_events` (§33.6; granted to `anon, authenticated, service_role`) | 0013a (built in P2) |

Error-code catalogue (message → HTTP): `bad_quantity 400` · `bad_ttl 400` · `bad_seat_count 400` · `idempotency_key_required 400` · `forbidden 403` · `tier_not_found 404` · `hold_not_found 404` · `order_not_found 404` · `plan_not_found 404` · `seat_not_found 404` · `sold_out 409 (detail=available)` · `per_order_limit 409 (detail=limit)` · `event_full 409` · `event_not_on_sale 409` · `tier_off_sale 409` · `hold_expired 409` · `payment_in_progress 409` · `already_paid 409` · `order_not_pending 409` · `order_exists_for_hold 409 (detail=order id)` · `use_plan_checkout 409` · `idempotency_key_reused 409` · `plan_exists 409 (detail=plan id)` · `plan_not_open 409` · `plan_already_extended 409` · `seat_taken 409` · `already_in_plan 409` · `seat_not_payable 409` · `seat_busy 409` · `version_conflict 409 (detail=current version)` · `free_tickets_unsupported 422` · `venue_capacity_below_events 422`.

### 18.1 Helpers (0001)

```sql
create or replace function app_env() returns text language sql stable security definer set search_path = public as $$
  select coalesce((select value from app_settings where key = 'environment'), 'production') $$;   -- unknown ⇒ production (safe default)

create or replace function app_now() returns timestamptz language sql volatile as $$
  select case when app_env() <> 'production' and nullif(current_setting('app.now_override', true), '') is not null
              then current_setting('app.now_override')::timestamptz else clock_timestamp() end $$;
-- tests: select set_config('app.now_override','2026-12-05T20:00:00+02', true) inside a transaction

create or replace function app_error(p_code text, p_sqlstate text default 'TS409', p_detail text default null)
returns void language plpgsql as $$
begin raise exception '%', p_code using errcode = p_sqlstate, detail = p_detail; end $$;

create or replace function fee_cents(p_price int) returns int language sql immutable as $$
  select ((p_price * 4 + 50) / 100) + 40 $$;          -- 4 % half-up + 40 cents; fee_cents(2800)=152 → 29.52

create or replace function short_name(p text) returns text language sql immutable as $$
  select case when position(' ' in btrim(p)) > 0
              then split_part(btrim(p), ' ', 1) || ' ' || upper(left(regexp_replace(btrim(p), '^.*\s', ''), 1)) || '.'
              else btrim(p) end $$;                   -- 'Maya Rusu' → 'Maya R.'

create or replace function gen_ticket_code() returns text language plpgsql volatile as $$
declare a constant text := '23456789ABCDEFGHJKMNPQRSTUVWXYZ'; b bytea := gen_random_bytes(8); s text := ''; i int;
begin for i in 0..7 loop s := s || substr(a, (get_byte(b, i) % 31) + 1, 1); end loop;
      return 'TSR-' || substr(s,1,4) || '-' || substr(s,5,4); end $$;

create or replace function audit(p_actor uuid, p_action text, p_entity text, p_entity_id uuid, p_meta jsonb default '{}')
returns void language sql as $$ insert into audit_log(actor_id, action, entity, entity_id, metadata) values (p_actor, p_action, p_entity, p_entity_id, p_meta) $$;

create or replace function _lock_tiers(p_ids uuid[]) returns void language plpgsql as $$
begin perform 1 from ticket_types where id = any(p_ids) order by id for update; end $$;
```

### 18.2 Availability (read-only)

`get_availability(p_event uuid) returns table(ticket_type_id uuid, name text, price_cents int, fee_cents int, all_in_cents int, quantity_total int, quantity_sold int, held int, available int, per_order_max int, on_sale boolean, sold_out boolean)`
- Preconditions: none (public data). **Exception to the service-role-only rule (R-20):** `get_availability` and `search_events` (§33.6) are *read-only*, return public columns only, and are `GRANT EXECUTE … TO anon, authenticated, service_role`. Public pages therefore call them through the **anon/RLS server client** and never need the service key. The security-grants test whitelists exactly these two plus the RLS helpers.
- `available = greatest(quantity_total − quantity_sold − tier_held(id), 0)`; `on_sale = is_active AND event.status='published' AND app_now() between coalesce(tier window, event sales window)`; `sold_out = available = 0 AND on_sale`; `per_order_max = least(tier, event)`.
- No locks, no writes. Tests: T1 (post-condition), seed assertion "sold + held ≤ total".

### 18.3 Reserve, release, expire

#### `reserve_inventory(p_user, p_ticket_type, p_quantity, p_ttl_seconds) → jsonb`

| Field | Spec |
|---|---|
| Inputs | user (from session), tier id, quantity ≥ 1, ttl seconds (server computes `HOLD_SECONDS_CHECKOUT`) |
| Output | `{hold_id, item_id, expires_at, quantity, ticket_type_id, available_after, replaced_hold_id?}` |
| Preconditions | event `published`; tier active and inside its sale window; qty ≤ `least(tier.per_order_max, event.max_tickets_per_order)`; qty ≤ availability; event-level sold+held+qty ≤ `events.capacity` (defence in depth) |
| Reads | `ticket_types`, `events`, `inventory_holds/items` (via `tier_held`) |
| Writes | releases the user's previous single-buyer holds for this event; inserts 1 hold + 1 item |
| Transaction | one |
| Locks | L0 `(user,event)` → L1 **all** tiers involved (new tier ∪ tiers of the user's previous holds, id order) → L3 items → (via `_release_item`) L4/L5/L6 |
| Idempotency | none by design (a repeated call replaces the previous hold; the UI only calls it on selection change) |
| Errors | `bad_quantity`, `tier_not_found`, `event_not_on_sale`, `tier_off_sale`, `per_order_limit`, `sold_out`, `event_full`, `payment_in_progress` (previous hold has a processing payment) |
| Transitions | previous hold/items → `released(user)`; new hold `active` |
| Tests | **T1** (50 concurrent / 10 seats ⇒ exactly 10 succeed), per-order limit, sale window, replacement releases old stock, replacement blocked while processing |

```sql
create or replace function reserve_inventory(p_user uuid, p_ticket_type uuid, p_quantity int, p_ttl_seconds int)
returns jsonb language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare v_event uuid; ev events%rowtype; tt ticket_types%rowtype; v_tiers uuid[]; v_prev record;
        v_avail int; v_limit int; v_hold uuid; v_item uuid; v_exp timestamptz; v_replaced uuid;
begin
  if p_quantity is null or p_quantity < 1 then perform app_error('bad_quantity','TS400'); end if;
  if p_ttl_seconds is null or p_ttl_seconds < 30 then perform app_error('bad_ttl','TS400'); end if;
  select event_id into v_event from ticket_types where id = p_ticket_type;
  if not found then perform app_error('tier_not_found','TS404'); end if;

  perform pg_advisory_xact_lock(hashtextextended('hold:' || p_user::text || ':' || v_event::text, 1));      -- L0
  select coalesce(array_agg(distinct i.ticket_type_id), '{}') into v_tiers
    from inventory_holds h join inventory_hold_items i on i.hold_id = h.id
   where h.user_id = p_user and h.event_id = v_event and h.crew_plan_id is null
     and h.status in ('active','partially_consumed') and i.status = 'active';
  v_tiers := array(select distinct x from unnest(v_tiers || p_ticket_type) x);
  perform _lock_tiers(v_tiers);                                                                              -- L1

  for v_prev in select h.id from inventory_holds h
                 where h.user_id = p_user and h.event_id = v_event and h.crew_plan_id is null
                   and h.status in ('active','partially_consumed') order by h.id loop
    perform _release_hold_items(v_prev.id, 'user');            -- raises payment_in_progress if a payment is processing
    v_replaced := v_prev.id;
  end loop;

  select * into ev from events where id = v_event;
  if ev.status <> 'published' then perform app_error('event_not_on_sale'); end if;
  select * into tt from ticket_types where id = p_ticket_type;                          -- fresh read under lock
  if not tt.is_active
     or app_now() < coalesce(tt.sale_start_at, ev.sales_start_at)
     or app_now() > coalesce(tt.sale_end_at,  ev.sales_end_at) then perform app_error('tier_off_sale'); end if;
  v_limit := least(tt.per_order_max, ev.max_tickets_per_order);
  if p_quantity > v_limit then perform app_error('per_order_limit','TS409', v_limit::text); end if;
  v_avail := tt.quantity_total - tt.quantity_sold - tier_held(tt.id);
  if p_quantity > v_avail then perform app_error('sold_out','TS409', greatest(v_avail,0)::text); end if;
  if (select coalesce(sum(quantity_sold + tier_held(id)), 0) from ticket_types where event_id = v_event) + p_quantity > ev.capacity
    then perform app_error('event_full'); end if;

  v_exp := app_now() + make_interval(secs => p_ttl_seconds);
  insert into inventory_holds(event_id, user_id, expires_at) values (v_event, p_user, v_exp) returning id into v_hold;
  insert into inventory_hold_items(hold_id, ticket_type_id, quantity) values (v_hold, p_ticket_type, p_quantity) returning id into v_item;
  return jsonb_build_object('hold_id', v_hold, 'item_id', v_item, 'expires_at', v_exp, 'quantity', p_quantity,
                            'ticket_type_id', p_ticket_type, 'available_after', v_avail - p_quantity, 'replaced_hold_id', v_replaced);
end $$;
```

#### `_release_item(p_item uuid, p_reason text) → boolean` (internal; **caller already holds L1 and L2**)

Releases one hold item; returns `false` when it **skips** a protected item.
- `p_reason ∈ ('expired','user','tier_deactivated','plan_cancelled','seat_removed')`.
- Steps: lock item (L3); if `status<>'active'` → `false`. If `protected_until > app_now()`: reason `user` → `app_error('payment_in_progress')`; otherwise → `false` (in-flight protection, BP L255). Then: item → `released` (+`released_reason`, `protected_until=null`); seat (if any) → `released` for reasons `expired|tier_deactivated|plan_cancelled` (L4); order on the item: `pending` → `failed` if reason `user` else `expired` (L5); payments of that order in `requires_payment|processing` → `failed` with `failure_code` = `hold_released_by_user | hold_expired | tier_deactivated | plan_cancelled` (L6); **return `true`**. Does **not** touch the hold header (the caller calls `_refresh_hold_status` once at the end — L7).
- `_release_hold_items(p_hold, p_reason)` loops over the hold's active items (id order) calling `_release_item`, then `_refresh_hold_status`.

```sql
create or replace function _release_item(p_item uuid, p_reason text) returns boolean
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare it inventory_hold_items%rowtype; v_fail text;
begin
  select * into it from inventory_hold_items where id = p_item for update;                                   -- L3
  if it.status <> 'active' then return false; end if;
  if it.protected_until is not null and it.protected_until > app_now() then
    if p_reason = 'user' then perform app_error('payment_in_progress'); end if;
    return false;
  end if;
  v_fail := case p_reason when 'user' then 'hold_released_by_user' when 'expired' then 'hold_expired' else p_reason end;
  update inventory_hold_items set status='released', released_reason=p_reason, protected_until=null where id = p_item;
  if p_reason in ('expired','tier_deactivated','plan_cancelled') then
    update crew_seats set status='released', paying_since=null
     where hold_item_id = p_item and status in ('invited','claimed','paying','payment_failed');               -- L4
  end if;
  update orders set status = case when p_reason='user' then 'failed' else 'expired' end, updated_at = app_now()
   where hold_item_id = p_item and status = 'pending';                                                       -- L5
  update payments set status='failed', failure_code=v_fail, updated_at=app_now()
   where order_id in (select id from orders where hold_item_id = p_item) and status in ('requires_payment','processing'); -- L6
  return true;
end $$;
```

#### `release_hold(p_user, p_hold) → jsonb` and `fail_order(p_user, p_order) → jsonb`
- Resolve tier; L1 → L3; owner check (`hold.user_id = p_user`, else `hold_not_found` 404); Crew hold → `use_plan_checkout`; `_release_hold_items(hold,'user')` (raises `payment_in_progress` if processing); missing or already released → `{released:false}` (idempotent, `DELETE /api/holds/:id` returns 204 either way).
- `fail_order` = abandon checkout: same, resolving the hold from the order (R-03: this is the **only** way an order becomes `failed`). Order must be `pending` else `order_not_pending`.
- Tests: T1 (release restores availability), idempotent delete, blocked while processing.

#### `expire_hold(p_hold) → jsonb` / `expire_holds(p_limit int default 200) → jsonb` / `expire_plan_if_due(p_plan)` / `expire_order_if_due(p_order)`

```sql
create or replace function expire_hold(p_hold uuid) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare hd inventory_holds%rowtype; v_tiers uuid[]; it record; v_rel int := 0; v_skip int := 0;
begin
  select * into hd from inventory_holds where id = p_hold;
  if not found or hd.status in ('expired','released','consumed') or hd.expires_at > app_now()
    then return jsonb_build_object('released',0,'skipped',0,'not_due',true); end if;
  select array_agg(distinct ticket_type_id) into v_tiers from inventory_hold_items where hold_id = p_hold;
  perform _lock_tiers(v_tiers);                                                                  -- L1
  if hd.crew_plan_id is not null then perform 1 from crew_plans where id = hd.crew_plan_id for update; end if;   -- L2
  select * into hd from inventory_holds where id = p_hold;                                      -- re-read after locks (no row lock)
  if hd.status in ('expired','released','consumed') or hd.expires_at > app_now()
    then return jsonb_build_object('released',0,'skipped',0,'not_due',true); end if;        -- extension or concurrent sweep won
  for it in select id from inventory_hold_items where hold_id = p_hold and status='active' order by id loop
    if _release_item(it.id, 'expired') then v_rel := v_rel + 1; else v_skip := v_skip + 1; end if;
  end loop;
  perform _refresh_hold_status(p_hold);
  if hd.crew_plan_id is not null then perform _refresh_plan_status(hd.crew_plan_id); end if;
  return jsonb_build_object('released', v_rel, 'skipped', v_skip);
end $$;

create or replace function expire_holds(p_limit int default 200) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare h record; n int := 0; r jsonb; errs int := 0;
begin
  for h in select id from inventory_holds
            where status in ('active','partially_consumed') and expires_at <= app_now()
            order by expires_at limit p_limit loop
    begin r := expire_hold(h.id); n := n + coalesce((r->>'released')::int, 0);
    exception when others then errs := errs + 1; raise warning 'expire_hold % failed: %', h.id, sqlerrm; end;   -- subtransaction: one bad hold never blocks the sweep
  end loop;
  return jsonb_build_object('released_items', n, 'errors', errs);
end $$;
```
- **Protected items** (payment `processing`, `protected_until` in the future) are skipped and the hold keeps `expires_at < now`; the next sweep revisits it, and once `protected_until` passes the item is released (BP: "until the payment resolves or 10 minutes pass").
- `expire_plan_if_due(plan)`: `if plan.expires_at <= app_now() then expire_hold(plan.hold_id)`. `expire_order_if_due(order)`: same on `order.hold_id`. These are the **lazy-expiry hooks** called at the top of `GET /api/plans/:id`, `GET /api/orders/:id`, `claim_seat`, `create_seat_order`, `begin_payment`, `create_payment_attempt` so correctness never depends on the scheduler (R-09).
- Idempotency: running twice releases nothing the second time. Tests: **T5**, **T6**, sweep with a poisoned hold continues.

```sql
create or replace function _refresh_hold_status(p_hold uuid) returns void language plpgsql as $$
declare a int; c int; r int; allexp boolean;
begin
  select count(*) filter (where status='active'), count(*) filter (where status='consumed'),
         count(*) filter (where status='released'), coalesce(bool_and(released_reason='expired') filter (where status='released'), false)
    into a, c, r, allexp from inventory_hold_items where hold_id = p_hold;
  update inventory_holds set status = case
      when a > 0 and c > 0 then 'partially_consumed'
      when a > 0           then 'active'
      when c > 0           then 'consumed'               -- BP: consumed when none remain active
      when allexp          then 'expired'
      else 'released' end
   where id = p_hold;
end $$;
```

### 18.4 Orders and payment attempts

#### `create_order(p_user, p_idempotency_key, p_hold_id, p_provider, p_promo_code, p_source) → jsonb`
Wrapper for single-buyer holds: resolves the hold's only item, then `_create_order_for_item`. `create_seat_order` (§18.7) calls the same internal function.

```sql
create or replace function _create_order_for_item(p_user uuid, p_idem text, p_hold uuid, p_item uuid, p_seat uuid,
                                                  p_provider text, p_promo text, p_source text)
returns jsonb language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare ex orders%rowtype; it inventory_hold_items%rowtype; hd inventory_holds%rowtype; tt ticket_types%rowtype;
        v_price int; v_fee int; v_sub int; v_fees int; v_disc int := 0; v_total int; v_order uuid; v_promo uuid;
begin
  if p_idem is null or length(p_idem) not between 8 and 128 then perform app_error('idempotency_key_required','TS400'); end if;
  perform pg_advisory_xact_lock(hashtextextended('order:' || p_user::text || ':' || p_idem, 0));              -- L0
  select * into ex from orders where user_id = p_user and idempotency_key = p_idem;
  if found then
    if ex.hold_item_id <> p_item then perform app_error('idempotency_key_reused'); end if;
    return _order_payload(ex.id, true);                                         -- T4: replay returns the same order + payment
  end if;

  select * into tt from ticket_types where id = (select ticket_type_id from inventory_hold_items where id = p_item);
  perform _lock_tiers(array[tt.id]);                                                                         -- L1 (no-op if caller holds it)
  select * into hd from inventory_holds where id = p_hold;
  select * into it from inventory_hold_items where id = p_item for update;                                  -- L3
  if p_seat is null and (hd.user_id <> p_user) then perform app_error('hold_not_found','TS404'); end if;
  if p_seat is null and hd.crew_plan_id is not null then perform app_error('use_plan_checkout'); end if;
  if it.status <> 'active' or (hd.expires_at <= app_now() and coalesce(it.protected_until,'-infinity') <= app_now())
    then perform app_error('hold_expired'); end if;
  if exists (select 1 from orders where hold_item_id = p_item)
    then perform app_error('order_exists_for_hold','TS409', (select id::text from orders where hold_item_id = p_item)); end if;
  select * into tt from ticket_types where id = tt.id;
  if not tt.is_active then perform app_error('tier_off_sale'); end if;

  v_price := tt.price_cents; v_fee := fee_cents(v_price);                       -- server-side price & fee only (I-11)
  v_sub := v_price * it.quantity; v_fees := v_fee * it.quantity;
  -- S1 (FEATURE_PROMO): validate code, lock promo row, compute v_disc, increment used_count here. Absent in MUST build.
  v_total := v_sub + v_fees - v_disc;
  if v_total <= 0 then perform app_error('free_tickets_unsupported','TS422'); end if;

  insert into orders(user_id, event_id, status, subtotal_cents, fee_cents, discount_cents, total_cents, currency,
                     promo_code_id, source, hold_id, hold_item_id, crew_seat_id, idempotency_key)
  values (p_user, tt.event_id, 'pending', v_sub, v_fees, v_disc, v_total, 'EUR', v_promo, p_source, p_hold, p_item, p_seat, p_idem)
  returning id into v_order;
  insert into order_items(order_id, ticket_type_id, quantity, unit_price_cents, unit_fee_cents) values (v_order, tt.id, it.quantity, v_price, v_fee);
  insert into payments(order_id, attempt_no, provider, status, amount_cents) values (v_order, 1, p_provider, 'requires_payment', v_total);
  if p_seat is not null then update crew_seats set status='paying', order_id=v_order, paying_since=app_now() where id = p_seat; end if;
  return _order_payload(v_order, false);
end $$;
```
- `_order_payload(order, replayed)` returns `{order:{id,status,subtotal_cents,fee_cents,discount_cents,total_cents,currency,note,hold_id,crew_seat_id,expires_at}, payment:{id,provider,provider_ref,status,attempt_no,amount_cents}, tickets:[…ids…], replayed}` — **no client_secret is ever stored**; the handler obtains it from Stripe (§23.2).
- Locks: L0 → L1 → L3 (single buyer); for seats the caller already holds L1→L2→L3→L4. Errors/Transitions/Tests: errors listed in catalogue; creates `order pending` + `payment requires_payment (attempt 1)`; seat `claimed → paying`. **T4** (sequential and 20-way concurrent identical key ⇒ 1 order, 1 payment), totals test (T11), foreign hold ⇒ 404.

#### `create_payment_attempt(p_user, p_order, p_idem, p_provider) → jsonb`
Locks: L0 `(order,idem)` → L1 → L2 → L3 → L4 → L5. Preconditions: order owner; order `pending`; item effectively active (else lazy-expire and `hold_expired`); latest payment not `processing` while protected (`payment_in_progress`) and not `succeeded` (`already_paid`). If the latest attempt is `requires_payment` it is set `failed('superseded')`. Inserts attempt `n+1` (`requires_payment`, same amount, `idempotency_key`); seat `payment_failed → paying`. Idempotent via `unique(order_id, idempotency_key)`. Used by `POST /api/orders/:id/attempts` and by `create_seat_order` for `payment_failed` seats. Tests: retry after failure creates attempt 2 on the same order (T6), double-click yields one live attempt.

#### `set_payment_provider_ref(p_payment, p_ref) → void`
Sets `provider_ref` if null (idempotent when equal; different value ⇒ `idempotency_key_reused`). Plain update by id; no tier lock (does not affect inventory).

#### `begin_payment(p_user, p_order, p_payment, p_protect_seconds) → jsonb` (R-08)
- Locks: resolve; L1 → L2 → L3 → L4 → L5 → L6. Preconditions: owner; payment belongs to order and is the **latest attempt**; `payment.status` = `requires_payment` (if already `processing` → return the current payload, idempotent); order `pending`; item **effectively active** (else `hold_expired` — the client then shows expiry and does **not** call `confirmPayment`).
- `_mark_processing(payment, secs)`: payment → `processing`, `started_at = coalesce(started_at, now)`; `item.protected_until = greatest(coalesce(protected_until, now), now + secs)`; seat (if any) stays `paying`, `paying_since = now`.
- Why the tier lock: protection changes the effective-held set; it must serialise with `reserve_inventory` (§19.3).
- Tests: protected item survives `expire_hold` (**T6**); `begin_payment` after expiry is refused; double call is idempotent.

### 18.5 Payment events (the heart of correctness)

#### `apply_payment_event(p_provider, p_event_id, p_type, p_provider_ref, p_payment_id, p_amount_cents, p_failure_code, p_summary) → jsonb`
`p_type ∈ payment_succeeded | payment_failed | payment_canceled | payment_processing | refund_succeeded | refund_failed` (normalised by `lib/payments/events.ts`; any other Stripe type is acknowledged by the handler without calling SQL). `p_payment_id` is the fallback key read from PaymentIntent metadata.

```sql
create or replace function apply_payment_event(p_provider text, p_event_id text, p_type text, p_ref text, p_payment_id uuid,
                                               p_amount int, p_failure text, p_summary jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare we webhook_events%rowtype; res jsonb;
begin
  insert into webhook_events(provider, event_id, type, payload_summary) values (p_provider, p_event_id, p_type, p_summary)
    on conflict (provider, event_id) do nothing;
  select * into we from webhook_events where provider = p_provider and event_id = p_event_id for update;   -- serialises duplicates
  if we.processed_at is not null then return jsonb_build_object('status','duplicate'); end if;               -- R-13
  res := case p_type
    when 'payment_succeeded'  then _on_payment_succeeded(p_provider, p_ref, p_payment_id, p_amount)
    when 'payment_failed'     then _on_payment_failed(p_provider, p_ref, p_payment_id, p_failure)
    when 'payment_canceled'   then _on_payment_failed(p_provider, p_ref, p_payment_id, 'canceled')
    when 'payment_processing' then _on_payment_processing(p_provider, p_ref, p_payment_id)
    when 'refund_succeeded'   then _on_refund_event(p_provider, p_ref, true,  null)
    when 'refund_failed'      then _on_refund_event(p_provider, p_ref, false, p_failure)
    else jsonb_build_object('status','ignored') end;
  if res->>'status' = 'retry' then                                    -- e.g. payment row not visible yet: leave unprocessed so the provider retries
    update webhook_events set error = res->>'reason' where provider = p_provider and event_id = p_event_id;
    return res;
  end if;
  update webhook_events set processed_at = app_now(), result = res->>'status', error = null where provider = p_provider and event_id = p_event_id;
  return res;
end $$;
```
One transaction: a crash anywhere rolls back **both** the `webhook_events` insert and the business effect, so the provider's retry reprocesses cleanly (fixes the crash window of BP L538).

#### `_on_payment_succeeded` — decision table (implement exactly)

Preamble: resolve payment → order → item → tier/plan by plain reads; lock **L1 tier → L2 plan → L3 item → L4 seat → L5 order → L6 payment**; re-read under lock.

| # | Condition (evaluated in this order) | Action | Result `status` |
|---|---|---|---|
| 0 | payment not found by `(provider, ref)` or `p_payment_id` | nothing | `retry` (handler returns 500 so the provider retries; reconcile later) |
| 1 | `payment.status ∈ (succeeded, refunded)` | nothing | `noop` |
| 2 | `p_amount ≠ payment.amount_cents` | audit `payment.amount_mismatch`; **no state change** | `amount_mismatch` (processed; needs a human) |
| 3 | Mark `payment → succeeded` (allowed from `requires_payment`, `processing`, **and `failed`** — provider-confirmed success wins, R-03) | | |
| 4 | `order.status ∈ (paid, refund_required, refunded, partially_refunded, cancelled)` | queue refund `(payment_id, 'duplicate_payment')` for the full amount; audit | `duplicate_payment` |
| 5 | `item.status='active'` **but not effective** (hold clock-expired, not protected) | `_release_item(item,'expired')`, re-read item (now `released`, order `expired`) → continue to 7 | — |
| 6 | `item.status='active'` and effective | consume item (`consumed`, `consumed_at`, `protected_until=null`); `ticket_types.quantity_sold += qty` | continue to 8 with `note=null` |
| 7 | item `released` (late path): if `tier.is_active` AND event `published` AND `quantity_total − quantity_sold − tier_held(tier) ≥ item.quantity` → re-reserve **in this same transaction**: item `released → consumed`, `quantity_sold += qty`, `note='late_confirmed'`; **else** order → `refund_required` (`note='late_payment_no_stock'`), queue refund `(payment_id,'late_payment_no_stock')`, audit `refund.queued`, seat unchanged | `late_confirmed` → continue to 8 · or `refund_required` → **return** |
| 8 | order → `paid` (`paid_at`, `note`); `_issue_tickets(order, item)`; seat: `paying/payment_failed/claimed → paid`; `released → paid` **only if `item.released_reason='expired'`** (BP L273), otherwise a `released/removed/declined` seat **stays as is** (BP L726); `_refresh_hold_status`; `_refresh_plan_status` | `paid` or `late_confirmed` |

Why step 5 matters: availability already excludes clock-expired unprotected items, so another buyer may have been given that stock; consuming it directly could oversell. Releasing first funnels every "after expiry" success through the single re-reserve decision at step 7.

#### `_on_payment_failed(provider, ref, payment_id, failure_code)`
Same preamble and lock order. (a) payment `succeeded|refunded|failed` → `noop`. (b) payment → `failed` (`failure_code`). (c) **If this payment is not the latest attempt** (`attempt_no < max(attempt_no)`) stop here (an old attempt failing must not disturb a newer one). (d) **Order stays `pending`** (R-03). (e) If `item.status='active'`: `protected_until = null` (nothing in flight any more); if `hold.expires_at ≤ now` → `_release_item(item,'expired')` (order → `expired`, seat → `released`); else seat `paying → payment_failed` (hold item stays active, BP L270). (f) `_refresh_hold_status`, `_refresh_plan_status`. Result `payment_failed` / `released_after_failure`.

#### `_on_payment_processing(...)`
Payment `requires_payment → processing` via `_mark_processing` when the item is effectively active; otherwise `noop` (a processing signal arriving after success/failure/expiry is ignored).

#### `_issue_tickets(order, item)`
Single `order_items` row per order (R-17). For `seq = 1..quantity`: `insert … on conflict (order_item_id, seq) do nothing` with a retry loop (≤ 5) on `unique_violation` of `tickets.code`. Owner = `order.user_id`, `attendee_name` = `profiles.display_name` snapshot. **Tickets exist only here** (I-03). Replays add nothing (I-02).

```sql
create or replace function _issue_tickets(p_order uuid) returns void language plpgsql as $$
declare o orders%rowtype; oi order_items%rowtype; v_name text; i int; tries int;
begin
  select * into o from orders where id = p_order;  select * into oi from order_items where order_id = p_order;
  select display_name into v_name from profiles where id = o.user_id;
  for i in 1..oi.quantity loop
    tries := 0;
    loop
      begin
        insert into tickets(order_item_id, event_id, ticket_type_id, owner_id, attendee_name, code, seq)
        values (oi.id, o.event_id, oi.ticket_type_id, o.user_id, v_name, gen_ticket_code(), i)
        on conflict (order_item_id, seq) do nothing;
        exit;
      exception when unique_violation then tries := tries + 1; if tries > 5 then raise; end if; end;
    end loop;
  end loop;
end $$;
```

#### State-machine enforcement (T12)
Each status column has a `BEFORE UPDATE OF status` trigger `enforce_<table>_transition()` that checks `(old,new)` against an allow-list; the same table is exported from `lib/domain/state-machines.ts` and a unit test asserts that **every pair not in the list raises** in Postgres and in TS.

| Machine | Allowed edges (anything else raises `illegal_transition`) |
|---|---|
| order | `pending→paid`, `pending→failed`, `pending→expired`, `pending→refund_required`, `expired→paid`, `expired→refund_required`, `failed→paid`, `failed→refund_required` (late; R-04), `paid→refunded`, `paid→partially_refunded`, `paid→cancelled`, `partially_refunded→refunded`, `refund_required→refunded` |
| payment | `requires_payment→processing`, `requires_payment→succeeded`, `requires_payment→failed`, `processing→succeeded`, `processing→failed`, `failed→succeeded` (provider-confirmed only), `succeeded→refunded` |
| ticket | `valid→used`, `valid→refunded`, `valid→cancelled` (and nothing out of `used/refunded/cancelled`; `used` tickets are not refunded in the prototype) |
| hold item | `active→consumed`, `active→released`, `released→consumed` (late re-reserve only) |
| seat | per BP table + `released→paid` (late), `payment_failed→released`, `paying→released` (after protection) |
| plan | `open→completed|partially_completed|expired|cancelled`, `expired→partially_completed|completed`, `partially_completed→completed` (late payments only) |
| refund | `queued→processing`, `processing→succeeded|failed`, `failed→processing` (retry), `failed→queued` is not allowed |

### 18.6 Refunds

| Function | Spec |
|---|---|
| `request_refund(p_actor, p_order, p_reason)` | Internal/seed/S5 use (no HTTP in MUST, R-24). Order must be `paid` with a `succeeded` payment. Inserts refund `queued` (`amount = payment.amount`, `next_attempt_at = now`); sets the order's tickets to `refunded` (`cancelled` for `event_cancelled`) and **`credential_version + 1`** immediately (revoke at queue time so the Door refuses at once — **[TD]**, BP L637 says on success; both end states are identical). Does **not** change `quantity_sold` (R-11). Audit `refund.queued`. Unique in-flight `(payment_id, reason)` ⇒ replay safe. |
| `claim_refunds(p_limit, p_max_attempts)` | `SELECT … FROM refunds WHERE (status IN ('queued','failed') AND next_attempt_at <= app_now() AND needs_manual = false AND attempts < p_max_attempts) OR (status='processing' AND updated_at < app_now() - interval '10 minutes') ORDER BY next_attempt_at FOR UPDATE SKIP LOCKED LIMIT p_limit` → set `processing`, `attempts+1`; return rows with `provider`, `payment.provider_ref`, `amount`. |
| `record_refund_result(p_refund, p_ok, p_provider_ref, p_error, p_pending)` | `ok` → `_finish_refund`. `p_pending` (Stripe `pending`) → keep `processing`, store `provider_ref`. Failure → `failed`, `last_error`, `next_attempt_at = now + backoff` with backoff by attempts: **1 → 1 min, 2 → 5 min, 3 → 30 min, ≥4 → 60 min**; `attempts ≥ max` ⇒ `needs_manual = true`, audit `refund.manual_required` (drives the Studio banner, BP L636). The **order stays `refund_required`**, never silently `refunded` (**T10**). |
| `_finish_refund(refund)` | Locks L5 order → L6 payment. refund `succeeded`; payment `refunded`; order → `refunded` (if the sum of succeeded refunds equals the order total) else `partially_refunded` (state exists; **no prototype flow produces it**); reason `duplicate_payment` leaves the order untouched (only that payment becomes `refunded`); audit `refund.succeeded`. |
| `_on_refund_event(provider, ref, ok, err)` | Locates the refund by `provider_ref`; calls `_finish_refund` or the failure branch; idempotent on terminal states. |
| `list_stale_pending_payments(p_minutes)` | Payments `requires_payment|processing`, order `pending`, `created_at < now − p_minutes`, `provider='stripe'`, `provider_ref is not null` — input to `/api/internal/reconcile` (BP L638: 15 min). |

### 18.7 Crew Plans

All seat operations share one rule: **a plan has one tier, one hold, N items of quantity 1, N seats** (R-23).

#### `create_crew_plan(p_host, p_event, p_tier, p_seats, p_name, p_idem, p_ttl_seconds) → jsonb`

| Field | Spec |
|---|---|
| Preconditions | event published; tier active and on sale; `2 ≤ p_seats ≤ least(6, tier.per_order_max, event.max_tickets_per_order)`; `p_seats ≤ available`; host has no other `open`, unexpired plan for this event (`plan_exists`, detail = plan id) |
| Locks | L0 `(host,key)` → L1 tier |
| Writes | 1 hold (`crew_plan_id` set), 1 plan, N items (qty 1, `crew_seat_id`), N seats (seat 1 = host `claimed`, `display_name` snapshot; others `invited`) — all with client-generated UUIDs so the **deferred circular FKs** validate at COMMIT |
| Output | `{plan_id, hold_id, expires_at, seats:[{id,seat_no,status}], available_after}` (the invite URL is built by the handler: `${NEXT_PUBLIC_SITE_URL}/plans/${plan_id}`) |
| Idempotency | `unique(host_id, idempotency_key)` ⇒ replay returns the same plan |
| Errors | `bad_seat_count`, `sold_out`, `plan_exists`, `event_not_on_sale`, `tier_off_sale`, `event_full` |
| Rollback | any exception rolls back hold, plan, items and seats together (nothing partial) |
| Tests | **T5**, concurrent creation on the last seats (T1-style), duplicate key, insufficient inventory, circular-FK atomicity |

```sql
-- core of create_crew_plan (after the checks, under L1)
v_exp := app_now() + make_interval(secs => p_ttl_seconds);
insert into inventory_holds(id, event_id, user_id, crew_plan_id, expires_at) values (v_hold, p_event, p_host, v_plan, v_exp);
insert into crew_plans(id, event_id, host_id, name, status, hold_id, expires_at, idempotency_key)
  values (v_plan, p_event, p_host, coalesce(nullif(btrim(p_name),''),'My crew'), 'open', v_hold, v_exp, p_idem);
for i in 1..p_seats loop
  v_seat := gen_random_uuid(); v_item := gen_random_uuid();
  insert into inventory_hold_items(id, hold_id, ticket_type_id, crew_seat_id, quantity) values (v_item, v_hold, p_tier, v_seat, 1);
  insert into crew_seats(id, plan_id, seat_no, ticket_type_id, user_id, display_name, status, hold_item_id)
  values (v_seat, v_plan, i, p_tier, case when i=1 then p_host end, case when i=1 then v_host_name end,
          case when i=1 then 'claimed' else 'invited' end, v_item);
end loop;
```

#### `claim_seat(p_user, p_plan, p_seat) → jsonb`
Steps: `expire_plan_if_due(plan)` (lazy expiry; takes L1→L2 if due) → lock plan (L2) → plan must be `open` (`plan_not_open`) → lock seat (L4) → seat must be `invited` (`seat_taken`) → set `user_id`, `display_name` (from `profiles`), `status='claimed'`; the partial unique index `(plan_id,user_id)` turns a second seat for the same user into `already_in_plan`. Item stays active. Idempotent: the same user claiming the seat they already hold returns it. Tests: two concurrent claims of one seat ⇒ exactly one winner (**T5** variant), one seat per user.

#### `create_seat_order(p_user, p_idem, p_plan, p_seat, p_provider, p_source) → jsonb`
Lazy expiry first; resolve item/tier; L1 → L2 → L3 → L4 (seat); require `seat.user_id = p_user`, plan `open`. If `seat.status='claimed'` and `seat.order_id is null` → `_create_order_for_item(…, p_seat)` (seat → `paying`). If `seat.status='payment_failed'` (order exists) → `create_payment_attempt` on that order (seat → `paying`). If `seat.status='paying'` with the **same** idempotency key → replay; with another key → `seat_busy`. Other states → `seat_not_payable`.

#### `extend_crew_plan(p_host, p_plan, p_seconds)`
L1 → L2; host only; plan `open`, `extended=false` (`plan_already_extended`), `expires_at > now` (else `plan_not_open`); `inventory_holds.expires_at += p_seconds` and `crew_plans.expires_at` equal (invariant I-14); `extended=true`. No availability check — the seats are already held (BP L252).

#### `cancel_crew_plan(p_host, p_plan)`
L1 → L2 → L3 (items) …; host only; plan `open` (idempotent if already `cancelled`). For each seat: unpaid, not protected → `_release_item(item,'plan_cancelled')` (seat → `released`); `paying` seat with a **protected** item is skipped (keeps protection, resolves normally, may still pay and keep its ticket); paid seats untouched. Plan → `cancelled`; `_refresh_hold_status`; audit `crew.plan_cancelled`; **no automatic refunds** (BP L257).

#### `leave_seat(p_user, p_plan, p_seat)` / `remove_seat(p_host, p_plan, p_seat)` (R-14; cut first under H30)
`leave_seat`: own seat `claimed` → `declined`. `remove_seat`: host removes `invited|claimed` (not host seat, not `paying/paid`) → `removed`. Both release the item with reason `seat_removed` (availability restored) and call `_refresh_plan_status`. A seat is never re-offered (R-23).

#### `_refresh_plan_status(p_plan)` — plan state computed from seats

```sql
create or replace function _refresh_plan_status(p_plan uuid) returns void language plpgsql as $$
declare pl crew_plans%rowtype; live int; paid int; inflight int; expired boolean; v_new text;
begin
  select * into pl from crew_plans where id = p_plan;
  if pl.status = 'cancelled' then return; end if;
  select count(*) filter (where s.status not in ('removed','declined')),
         count(*) filter (where s.status = 'paid'),
         count(*) filter (where s.status = 'paying' and i.status = 'active' and i.protected_until > app_now())
    into live, paid, inflight
    from crew_seats s join inventory_hold_items i on i.id = s.hold_item_id where s.plan_id = p_plan;
  expired := pl.expires_at <= app_now();
  v_new := case
    when paid > 0 and paid = live                              then 'completed'
    when pl.status = 'open' and (not expired or inflight > 0)  then 'open'
    when paid = 0                                              then 'expired'
    else 'partially_completed' end;
  if v_new <> pl.status then update crew_plans set status = v_new where id = p_plan; end if;
end $$;
```

#### `get_plan_view(p_plan, p_viewer uuid|null) → jsonb`
Lazy expiry first. Returns plan header (`status, expires_at, extended, server_now, host display name, event {slug,title,starts_at}, tier {name, all_in_cents}`), seats `[{id, seat_no, status, display_name, is_mine, is_host}]` — **public fields only** (no user ids, emails, order ids) — plus, for the viewer's own seat, `order_id` and `can_pay`. For anonymous viewers `is_mine=false`. Used by `GET /api/plans/:id` (polled every 3 s).

### 18.8 Door

#### `check_in(p_scanner, p_event, p_ticket, p_token_event, p_token_ver, p_gate, p_method, p_reason, p_always_open, p_window_minutes) → jsonb`
The handler has **already** verified the JWT signature/expiry in TypeScript (failures call `record_invalid_scan`). `p_event` is the scanner's event (from the URL, authorised via `event_staff`).

| Step (in order, one transaction) | Rule |
|---|---|
| 1 | SQL re-checks `event_staff(event=p_event, user=p_scanner)`; `manual` requires role `lead` and `length(btrim(p_reason)) ≥ 3` else `forbidden` / check violation |
| 2 | `p_token_event is distinct from p_event` (scan mode) → insert `check_ins(result='wrong_event', ticket_id = p_ticket if it exists)`; return `{result:'wrong_event'}` — **no holder data** returned (privacy) |
| 3 | `select … from tickets where id=p_ticket for update` (scan: not found ⇒ `invalid / ticket_not_found`); `ticket.event_id <> p_event` ⇒ `wrong_event` |
| 4 | Entry window (unless `p_always_open`): event `published` and `app_now() between coalesce(doors_at,starts_at) − p_window_minutes and ends_at + 2h`, else `invalid / outside_entry_window` or `event_not_open` (R-31) |
| 5 | `ticket.status in ('refunded','cancelled')` ⇒ `refunded`; scan mode and `p_token_ver <> credential_version` ⇒ `invalid / stale_credential` |
| 6 | `ticket.status='used'` ⇒ insert `duplicate` row; return `{result:'duplicate', first_scan:{at,gate,method}}` (looked up from the `entered` row) |
| 7 | `ticket.status='valid'` ⇒ `update tickets set status='used'`; insert `entered`; on `unique_violation` of `check_ins_one_entry` (impossible while the row lock is held, kept as backstop) ⇒ treat as duplicate; manual ⇒ `audit('checkin.manual', …, {reason})` |
| Output | `{result, detail?, holder:'Maya R.', tier:'General Admission', ticket_code, first_scan?, occupancy:{entered, capacity}}` |

Locks: only the `tickets` row. **T7**: duplicate returns first scan data; 20 concurrent scans ⇒ exactly one `entered`. Tests also: wrong event recorded, refunded, stale `ver` after refund, manual without reason rejected, scanner of event A on event B.

#### `record_invalid_scan(p_scanner, p_event, p_detail, p_ticket)`
Staff re-check, then insert `check_ins(ticket_id=null, event_id=p_event, result='invalid', detail=p_detail)` for `bad_signature | malformed | expired | unknown_kid`. Returns `{result:'invalid', detail}`. (The handler rate-limits to protect the table.)

#### `door_lookup(p_staff, p_event, p_query, p_limit default 10) → jsonb`
Staff re-check; query length ≥ 2. If `p_query ~* '^TSR-'` → exact `tickets.code`; else `unaccent(lower(attendee_name)) % unaccent(lower(q))` / `ILIKE '%q%'` ordered by `similarity` desc. Returns **only** `{ticket_id, code, holder:'Luca P.', tier, status, entered_at, can_manual}` for tickets of **that event**. No email, order, or payment fields. Tests: no cross-event hits; minimal-field assertion (T9 door part).

#### `door_occupancy(p_staff, p_event) → {entered, capacity, last_entries:[{holder,at}] (5)}`
`entered = count(check_ins where result='entered')`; capacity = `events.capacity`.

### 18.9 Studio and publishing

#### `publish_event(p_actor, p_event, p_expected_version) → jsonb`
Role check `is_org_member(event.organization_id, ['owner','manager'])` else `forbidden`; lock the event row `FOR UPDATE`; `version ≠ expected` ⇒ `version_conflict` (detail = current); status must be `draft` (`published` ⇒ idempotent `{ok:true}`); compute `_publish_blockers(event)`; **if any ⇒ return `{ok:false, blockers:[{code,message,field}]}`** (handler → 422); else `set_config('app.publishing','on',true)`, `update events set status='published', published_at=app_now()`, audit `event.published`, return `{ok:true, event:{id,slug,status,version}}`.

`_publish_blockers` (mirrored 1:1 in `lib/domain/publish-checklist.ts`, T13):

| Code | Rule | Message example |
|---|---|---|
| `title_invalid` | length 3–120 | |
| `summary_missing` / `description_missing` | non-empty | |
| `category_missing`, `venue_missing` | not null | |
| `dates_missing` / `dates_invalid` | `starts_at`, `ends_at` set and `ends_at > starts_at`; `doors_at ≤ starts_at` | |
| `starts_in_past` | `starts_at > app_now()` | |
| `sales_window_invalid` | both set and `sales_start_at < sales_end_at` | |
| `sales_end_after_start` | `sales_end_at ≤ starts_at` (R-30) | "Ticket sales must end before the event starts." |
| `capacity_missing` / `capacity_exceeds_venue` | `0 < capacity ≤ venue.capacity` | "Event capacity 1,350 exceeds venue capacity 1,200." |
| `no_active_tiers` | ≥ 1 active tier | |
| `tier_price_invalid` | every active tier `price_cents > 0` (R-32) | |
| `tier_quantity_invalid` | every active tier `quantity_total > 0` | |
| `tiers_exceed_capacity` | `Σ quantity_total (active) ≤ least(events.capacity, venue.capacity)` | **"Tiers total 350; venue capacity is 300."** (BP L753, L868) |
| `tier_window_invalid` | tier window inside the event sales window | |

#### Studio write guards (triggers, enforced even for the user-scoped client)
- `ticket_types_guard` (BEFORE INSERT/UPDATE/DELETE): capacity sum rule using `SELECT … FROM events … FOR NO KEY UPDATE`; **price immutable once any `order_items` row references the tier**; `quantity_total ≥ quantity_sold + tier_held(id)`; delete forbidden if referenced by items/orders (BP L755).
- `events_guard` (BEFORE UPDATE): `slug` and `organization_id` immutable after publish; `venue_id` locked once any order exists; `capacity` cannot drop below Σ(sold+held); date changes after sales began allowed only when `current_setting('app.confirm_dates')='on'` (the handler sets it only when the request has `confirm_date_change: true`) and are audited (`event.dates_changed`); status changes only inside `publish_event` / S5 cancel (guard on `app.publishing`) — so a client with RLS write access **cannot self-publish** by `PATCH status`.
- `events_bump_version` (BEFORE UPDATE): `new.version = old.version + 1`. The `PATCH` handler issues `UPDATE … WHERE id=$1 AND version=$2` and returns `version_conflict` when 0 rows (**optimistic concurrency**, BP L756).
- `set_ticket_type_active(p_actor, p_tier, p_active)`: role check; L1; for deactivation: collect plans of active items (plain), lock plans (id order), release un-protected active items with `tier_deactivated` (R-17), `_refresh_hold_status/_plan_status`; audit.

#### Read models
- `studio_overview(p_user, p_org)`: membership check (any role) → `{kpis:{revenue_cents, tickets_sold, orders, avg_order}, sales:[8 weekly buckets {week_start, revenue_cents, tickets}], pace:{event_id,title,sold,capacity_active,target_to_date,state:'ahead'|'on_pace'|'behind'}, refund_alerts:[…]}`. **Revenue** = Σ `total_cents` of orders `paid|partially_refunded` minus succeeded refunds; **tickets sold** = tickets `valid|used`; **pace target** = `Σ active quantity_total × clamp((now − sales_start)/(sales_end − sales_start), 0, 1)`; state `ahead` if `sold ≥ 1.05×target`, `behind` if `< 0.95×target`, else `on_pace` (**plain arithmetic**, R-22). Featured event = the org's published event with the nearest future `starts_at` (Nocturne for Dani).
- `studio_recent_orders(p_user, p_org, 10)`, `studio_attendees(p_user, p_event, p_q, p_limit, p_cursor)` (row per ticket: code, attendee name, **buyer email**, tier, ticket status, order id/status, ordered at, checked-in at), `studio_refund_alerts(p_user, p_org)` (refunds with `needs_manual`).

### 18.10 Demo reset (0014)

```sql
create or replace function demo_reset() returns void language plpgsql security definer set search_path = public, extensions, pg_temp as $$
begin
  if app_env() = 'production' then perform app_error('forbidden_in_production','TS403'); end if;
  perform set_config('app.allow_audit_reset','on', true);
  truncate table check_ins, tickets, refunds, payments, order_items, orders, crew_seats, crew_plans,
                 inventory_hold_items, inventory_holds, promo_codes, ticket_types, event_performers, events,
                 performers, venues, event_staff, organization_members, organizations, webhook_events, audit_log
         restart identity cascade;
  delete from profiles;   -- cascades nothing else (all dependents truncated)
  delete from auth.users where email like '%@demo.tessera.test' or email like '%.demo.test';
end $$;
```
Cyclic FKs: `TRUNCATE … CASCADE` handles the set. Not granted to anyone but `service_role`; the **only** caller is `scripts/seed/reset.ts`; no HTTP route exposes it.

### 18.11 Function test matrix (traceability)

| Function(s) | Blueprint tests | Extra tests in this plan |
|---|---|---|
| `reserve_inventory`, `release_hold`, `expire_hold(s)` | T1, T5, T6 | per-order limit, windows, replacement, poisoned-sweep, lock-order stress |
| `create_order`, `create_payment_attempt`, `begin_payment` | T4, T6, T11 | foreign hold 404, expired hold, `order_exists_for_hold` |
| `apply_payment_event` + `_on_*` | T2, T3, T12 | out-of-order (failed after succeeded; processing after succeeded), duplicate success ⇒ refund, amount mismatch, crash-rollback atomicity (kill after insert) |
| refunds | T10 | stuck `processing` re-claim, `needs_manual` banner data |
| crew | T5, T6 | concurrent claim, one seat per user, extend once, cancel with in-flight seat, late payment on `removed` seat, completed/partially_completed recompute |
| door | T7, T8(SQL part), T9 | wrong event recorded, manual reason, occupancy equals `entered` rows |
| studio | T13 | stale `version`, locked fields after sales, viewer cannot publish (RLS+function) |

Next: **`03c-rls-security.md`** — section 20 (RLS and authorization), then **`04-backend-api.md`** — sections 21–25.
