import { afterAll, describe, expect, it } from "vitest";
import { closePool, expectError, inRollback, q, uid } from "../helpers/db";
import { makePublishedEvent, makeTier, makeUser } from "../helpers/fixtures";
import type { PoolClient } from "pg";

afterAll(closePool);

async function hold(c: PoolClient, user: string, event: string, tier: string, qty = 1, seconds = 600) {
  const h = (await c.query("insert into inventory_holds (event_id, user_id, expires_at) values ($1,$2, now() + make_interval(secs => $3)) returning id", [event, user, seconds])).rows[0].id as string;
  const i = (await c.query("insert into inventory_hold_items (hold_id, ticket_type_id, quantity) values ($1,$2,$3) returning id", [h, tier, qty])).rows[0].id as string;
  return { hold: h, item: i };
}

async function order(c: PoolClient, user: string, event: string, h: { hold: string; item: string }, total = 2952, key = `key-${uid()}`) {
  const r = await c.query(
    "insert into orders (user_id, event_id, subtotal_cents, fee_cents, total_cents, hold_id, hold_item_id, idempotency_key) values ($1,$2,$3,$4,$5,$6,$7,$8) returning id",
    [user, event, 2800, total - 2800, total, h.hold, h.item, key],
  );
  return r.rows[0].id as string;
}

describe("inventory — tier_held() and the effective-hold rule", () => {
  it("counts active items of unexpired holds; ignores expired, released and consumed ones", async () => {
    await inRollback(async (c) => {
      const { event } = await makePublishedEvent(c);
      const tier = await makeTier(c, event, { total: 100 });
      const u = (await makeUser(c)).id;
      await hold(c, u, event, tier, 3, 600); // counts
      await hold(c, u, event, tier, 4, -10); // clock-expired but still 'active' in the table: must NOT count
      const rel = await hold(c, u, event, tier, 5, 600);
      await c.query("update inventory_hold_items set status='released' where id=$1", [rel.item]); // must NOT count
      const con = await hold(c, u, event, tier, 6, 600);
      await c.query("update inventory_hold_items set status='consumed' where id=$1", [con.item]); // must NOT count
      expect((await c.query("select tier_held($1) h", [tier])).rows[0].h).toBe(3);
    });
  });

  it("an expired hold whose payment is still protected keeps counting until protection ends", async () => {
    await inRollback(async (c) => {
      const { event } = await makePublishedEvent(c);
      const tier = await makeTier(c, event, { total: 100 });
      const u = (await makeUser(c)).id;
      const h = await hold(c, u, event, tier, 2, -60);
      expect((await c.query("select tier_held($1) h", [tier])).rows[0].h).toBe(0);
      await c.query("update inventory_hold_items set protected_until = now() + interval '5 minutes' where id=$1", [h.item]);
      expect((await c.query("select tier_held($1) h", [tier])).rows[0].h).toBe(2);
      await c.query("update inventory_hold_items set protected_until = now() - interval '1 second' where id=$1", [h.item]);
      expect((await c.query("select tier_held($1) h", [tier])).rows[0].h).toBe(0);
    });
  });

  it("hold item quantity must be positive; status values are constrained", async () => {
    await inRollback(async (c) => {
      const { event } = await makePublishedEvent(c);
      const tier = await makeTier(c, event);
      const u = (await makeUser(c)).id;
      const h = (await c.query("insert into inventory_holds (event_id, user_id, expires_at) values ($1,$2, now()+interval '1 min') returning id", [event, u])).rows[0].id;
      expect((await expectError(c, "insert into inventory_hold_items (hold_id, ticket_type_id, quantity) values ($1,$2,0)", [h, tier])).code).toBe("23514");
      expect((await expectError(c, "insert into inventory_hold_items (hold_id, ticket_type_id, quantity, status) values ($1,$2,1,'bogus')", [h, tier])).code).toBe("23514");
    });
  });
});

describe("crew plans — circular keys and seat rules", () => {
  it("a plan, its hold, items and seats can be created in ONE transaction (deferred FKs)", async () => {
    await inRollback(async (c) => {
      const { event } = await makePublishedEvent(c);
      const tier = await makeTier(c, event, { total: 10 });
      const host = (await makeUser(c)).id;
      const [plan, hold1, item1, seat1] = (await c.query("select gen_random_uuid() a, gen_random_uuid() b, gen_random_uuid() c, gen_random_uuid() d")).rows.map((r) => [r.a, r.b, r.c, r.d])[0] as string[];
      await c.query("insert into inventory_holds (id, event_id, user_id, crew_plan_id, expires_at) values ($1,$2,$3,$4, now()+interval '15 min')", [hold1, event, host, plan]);
      await c.query("insert into crew_plans (id, event_id, host_id, hold_id, expires_at) values ($1,$2,$3,$4, now()+interval '15 min')", [plan, event, host, hold1]);
      await c.query("insert into inventory_hold_items (id, hold_id, ticket_type_id, crew_seat_id, quantity) values ($1,$2,$3,$4,1)", [item1, hold1, tier, seat1]);
      await c.query("insert into crew_seats (id, plan_id, seat_no, ticket_type_id, user_id, status, hold_item_id) values ($1,$2,1,$3,$4,'claimed',$5)", [seat1, plan, tier, host, item1]);
      await c.query("set constraints all immediate"); // force the deferred checks now: must not throw
      expect((await c.query("select count(*)::int n from crew_seats where plan_id=$1", [plan])).rows[0].n).toBe(1);
    });
  });

  it("a plan pointing at a hold that does not exist is rejected at commit", async () => {
    await inRollback(async (c) => {
      const { event } = await makePublishedEvent(c);
      const host = (await makeUser(c)).id;
      await c.query("insert into crew_plans (event_id, host_id, hold_id, expires_at) values ($1,$2, gen_random_uuid(), now()+interval '15 min')", [event, host]);
      const e = await expectError(c, "set constraints all immediate");
      expect(e.code).toBe("23503");
    });
  });

  it("one live seat per user per plan; a released seat does not block re-joining", async () => {
    await inRollback(async (c) => {
      const { event } = await makePublishedEvent(c);
      const tier = await makeTier(c, event, { total: 10 });
      const host = (await makeUser(c)).id;
      const luca = (await makeUser(c)).id;
      const plan = (await c.query("select gen_random_uuid() id")).rows[0].id as string;
      const h = (await c.query("insert into inventory_holds (event_id, user_id, crew_plan_id, expires_at) values ($1,$2,$3, now()+interval '15 min') returning id", [event, host, plan])).rows[0].id;
      await c.query("insert into crew_plans (id, event_id, host_id, hold_id, expires_at) values ($1,$2,$3,$4, now()+interval '15 min')", [plan, event, host, h]);
      const seats: string[] = [];
      for (let n = 1; n <= 3; n++) {
        const seat = (await c.query("select gen_random_uuid() id")).rows[0].id as string;
        const item = (await c.query("insert into inventory_hold_items (hold_id, ticket_type_id, crew_seat_id, quantity) values ($1,$2,$3,1) returning id", [h, tier, seat])).rows[0].id;
        await c.query("insert into crew_seats (id, plan_id, seat_no, ticket_type_id, status, hold_item_id) values ($1,$2,$3,$4,'invited',$5)", [seat, plan, n, tier, item]);
        seats.push(seat);
      }
      await c.query("update crew_seats set user_id=$2, status='claimed' where id=$1", [seats[0], luca]);
      const e = await expectError(c, "update crew_seats set user_id=$2, status='claimed' where id=$1", [seats[1], luca]);
      expect(e.code).toBe("23505");
      expect(e.constraint).toBe("crew_seats_one_live_seat_per_user");
      await c.query("update crew_seats set status='released' where id=$1", [seats[0]]);
      await c.query("update crew_seats set user_id=$2, status='claimed' where id=$1", [seats[1], luca]); // allowed now
      expect((await expectError(c, "update crew_seats set seat_no=1 where id=$1", [seats[1]])).constraint).toBe("crew_seats_seat_no");
    });
  });
});

describe("commerce constraints", () => {
  it("order total must equal subtotal + fee - discount and be positive", async () => {
    await inRollback(async (c) => {
      const { event } = await makePublishedEvent(c);
      const tier = await makeTier(c, event);
      const u = (await makeUser(c)).id;
      const h = await hold(c, u, event, tier);
      const bad = (sub: number, fee: number, disc: number, total: number) =>
        expectError(c, "insert into orders (user_id,event_id,subtotal_cents,fee_cents,discount_cents,total_cents,hold_id,hold_item_id,idempotency_key) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)", [u, event, sub, fee, disc, total, h.hold, h.item, `k-${uid()}-xx`]);
      expect((await bad(2800, 152, 0, 2900)).constraint).toBe("orders_total_identity");
      expect((await bad(2800, 152, 100, 2952)).constraint).toBe("orders_total_identity");
      expect((await bad(0, 0, 0, 0)).constraint).toBe("orders_total_positive"); // free tickets are out of scope (R-32)
      await c.query("insert into orders (user_id,event_id,subtotal_cents,fee_cents,discount_cents,total_cents,hold_id,hold_item_id,idempotency_key) values ($1,$2,2800,152,100,2852,$3,$4,'good-key-1')", [u, event, h.hold, h.item]);
    });
  });

  it("idempotency key is unique per user (not globally); one order per hold item", async () => {
    await inRollback(async (c) => {
      const { event } = await makePublishedEvent(c);
      const tier = await makeTier(c, event, { total: 50 });
      const a = (await makeUser(c)).id;
      const b = (await makeUser(c)).id;
      const ha = await hold(c, a, event, tier);
      const hb = await hold(c, b, event, tier);
      const ha2 = await hold(c, a, event, tier);
      await order(c, a, event, ha, 2952, "same-key-123");
      await order(c, b, event, hb, 2952, "same-key-123"); // other user: allowed
      expect((await expectError(c, "insert into orders (user_id,event_id,subtotal_cents,fee_cents,total_cents,hold_id,hold_item_id,idempotency_key) values ($1,$2,2800,152,2952,$3,$4,'same-key-123')", [a, event, ha2.hold, ha2.item])).constraint).toBe("orders_idempotency");
      expect((await expectError(c, "insert into orders (user_id,event_id,subtotal_cents,fee_cents,total_cents,hold_id,hold_item_id,idempotency_key) values ($1,$2,2800,152,2952,$3,$4,'other-key-999')", [a, event, ha.hold, ha.item])).constraint).toBe("orders_one_per_item");
    });
  });

  it("payments: attempts are numbered per order; provider reference is unique per provider", async () => {
    await inRollback(async (c) => {
      const { event } = await makePublishedEvent(c);
      const tier = await makeTier(c, event);
      const u = (await makeUser(c)).id;
      const o = await order(c, u, event, await hold(c, u, event, tier));
      await c.query("insert into payments (order_id, attempt_no, provider, amount_cents, provider_ref) values ($1,1,'mock',2952,'pi_1')", [o]);
      expect((await expectError(c, "insert into payments (order_id, attempt_no, provider, amount_cents) values ($1,1,'mock',2952)", [o])).constraint).toBe("payments_attempt");
      expect((await expectError(c, "insert into payments (order_id, attempt_no, provider, amount_cents, provider_ref) values ($1,2,'mock',2952,'pi_1')", [o])).constraint).toBe("payments_provider_ref_idx");
      await c.query("insert into payments (order_id, attempt_no, provider, amount_cents, provider_ref) values ($1,2,'stripe',2952,'pi_1')", [o]); // same ref, other provider: allowed
      expect((await expectError(c, "insert into payments (order_id, attempt_no, provider, amount_cents) values ($1,3,'paypal',2952)", [o])).code).toBe("23514");
    });
  });

  it("refunds: one in-flight refund per payment and reason; a succeeded one frees the slot", async () => {
    await inRollback(async (c) => {
      const { event } = await makePublishedEvent(c);
      const tier = await makeTier(c, event);
      const u = (await makeUser(c)).id;
      const o = await order(c, u, event, await hold(c, u, event, tier));
      const p = (await c.query("insert into payments (order_id, provider, amount_cents) values ($1,'mock',2952) returning id", [o])).rows[0].id;
      await c.query("insert into refunds (order_id, payment_id, amount_cents, reason) values ($1,$2,2952,'late_payment_no_stock')", [o, p]);
      expect((await expectError(c, "insert into refunds (order_id, payment_id, amount_cents, reason) values ($1,$2,2952,'late_payment_no_stock')", [o, p])).constraint).toBe("refunds_inflight_idx");
      await c.query("insert into refunds (order_id, payment_id, amount_cents, reason) values ($1,$2,2952,'duplicate_payment')", [o, p]); // other reason: allowed
      await c.query("update refunds set status='processing' where reason='late_payment_no_stock' and payment_id=$1", [p]); // a refund must pass through processing
      await c.query("update refunds set status='succeeded' where reason='late_payment_no_stock' and payment_id=$1", [p]);
      await c.query("insert into refunds (order_id, payment_id, amount_cents, reason) values ($1,$2,2952,'late_payment_no_stock')", [o, p]); // slot freed
    });
  });

  it("webhook_events: the (provider, event_id) pair is the primary key", async () => {
    await inRollback(async (c) => {
      await c.query("insert into webhook_events (provider, event_id) values ('stripe','evt_1')");
      expect((await expectError(c, "insert into webhook_events (provider, event_id) values ('stripe','evt_1')")).code).toBe("23505");
      await c.query("insert into webhook_events (provider, event_id) values ('mock','evt_1')");
    });
  });
});

describe("tickets, entry rule, audit log", () => {
  async function ticket(c: PoolClient) {
    const { event } = await makePublishedEvent(c);
    const tier = await makeTier(c, event);
    const u = (await makeUser(c, "Maya Rusu")).id;
    const o = await order(c, u, event, await hold(c, u, event, tier));
    const oi = (await c.query("insert into order_items (order_id, ticket_type_id, quantity, unit_price_cents, unit_fee_cents) values ($1,$2,1,2800,152) returning id", [o, tier])).rows[0].id;
    const t = (await c.query("insert into tickets (order_item_id, event_id, ticket_type_id, owner_id, attendee_name, code) values ($1,$2,$3,$4,'Maya Rusu', gen_ticket_code()) returning id", [oi, event, tier, u])).rows[0].id as string;
    return { event, tier, user: u, oi, ticket: t };
  }

  it("a ticket can be entered ONCE: the second 'entered' row is rejected; 'duplicate' rows are unlimited", async () => {
    await inRollback(async (c) => {
      const t = await ticket(c);
      const ins = (result: string) => c.query("insert into check_ins (ticket_id, event_id, scanned_by, result) values ($1,$2,$3,$4)", [t.ticket, t.event, t.user, result]);
      await ins("entered");
      const e = await expectError(c, "insert into check_ins (ticket_id, event_id, scanned_by, result) values ($1,$2,$3,'entered')", [t.ticket, t.event, t.user]);
      expect(e.code).toBe("23505");
      expect(e.constraint).toBe("check_ins_one_entry");
      await ins("duplicate");
      await ins("duplicate");
    });
  });

  it("manual entry requires a reason of at least 3 characters; scans do not", async () => {
    await inRollback(async (c) => {
      const t = await ticket(c);
      const manual = (reason: string | null) => expectError(c, "insert into check_ins (ticket_id, event_id, scanned_by, method, result, reason) values ($1,$2,$3,'manual','entered',$4)", [t.ticket, t.event, t.user, reason]);
      expect((await manual(null)).constraint).toBe("check_ins_manual_needs_reason");
      expect((await manual("  ab ")).constraint).toBe("check_ins_manual_needs_reason");
      await c.query("insert into check_ins (ticket_id, event_id, scanned_by, method, result, reason) values ($1,$2,$3,'manual','entered','Phone not working')", [t.ticket, t.event, t.user]);
    });
  });

  it("invalid scans of forged tokens are recordable without a ticket", async () => {
    await inRollback(async (c) => {
      const t = await ticket(c);
      await c.query("insert into check_ins (ticket_id, event_id, scanned_by, result, detail) values (null,$1,$2,'invalid','bad_signature')", [t.event, t.user]);
    });
  });

  it("tickets: unique code, one row per (order item, seq), constrained status and code format", async () => {
    await inRollback(async (c) => {
      const t = await ticket(c);
      const ins = (code: string, seq: number, status = "valid") =>
        expectError(c, "insert into tickets (order_item_id, event_id, ticket_type_id, owner_id, attendee_name, code, seq, status) values ($1,$2,$3,$4,'x',$5,$6,$7)", [t.oi, t.event, t.tier, t.user, code, seq, status]);
      expect((await ins("TSR-2222-3333", 1)).constraint).toBe("tickets_one_per_seq"); // webhook replay cannot add a second set
      expect((await ins("not-a-code", 2)).code).toBe("23514");
      expect((await ins("TSR-0000-1111", 2)).code).toBe("23514"); // 0 and 1 are excluded from the alphabet
      expect((await ins("TSR-2222-3333", 2, "bogus")).code).toBe("23514");
    });
  });

  it("audit_log is append-only: UPDATE, DELETE and TRUNCATE are refused", async () => {
    await inRollback(async (c) => {
      await c.query("select audit(null, 'test.action', 'test', null, '{\"a\":1}')");
      expect((await expectError(c, "update audit_log set action='x'")).message).toMatch(/append-only/);
      expect((await expectError(c, "delete from audit_log")).message).toMatch(/append-only/);
      expect((await expectError(c, "truncate audit_log")).message).toMatch(/append-only/);
      expect((await c.query("select count(*)::int n from audit_log where action='test.action'")).rows[0].n).toBe(1);
    });
  });

  it("audit_log can be cleared only by the demo-reset path, and never in production", async () => {
    await inRollback(async (c) => {
      await c.query("insert into app_settings values ('environment','demo') on conflict (key) do update set value=excluded.value");
      await c.query("select audit(null,'x','t',null)");
      await c.query("select set_config('app.allow_audit_reset','on', true)");
      expect((await c.query("delete from audit_log")).rowCount).toBeGreaterThanOrEqual(1); // allowed in demo with the flag (other suites may have committed audit rows)
      await c.query("select audit(null,'y','t',null)"); // a row must exist: a row-level trigger never fires on a DELETE that matches nothing
      await c.query("update app_settings set value='production' where key='environment'");
      expect((await expectError(c, "delete from audit_log")).message).toMatch(/append-only/); // flag ignored in production
    });
  });
});

describe("table inventory", () => {
  it("all 22 expected domain tables exist and every one has RLS on", async () => {
    const rows = await q<{ tablename: string }>("select tablename from pg_tables where schemaname='public' order by 1");
    const expected = [
      "app_settings", "audit_log", "check_ins", "crew_plans", "crew_seats", "event_performers", "event_staff", "events",
      "inventory_hold_items", "inventory_holds", "order_items", "orders", "organization_members", "organizations",
      "payments", "performers", "profiles", "promo_codes", "refunds", "ticket_types", "tickets", "venues", "webhook_events",
    ];
    expect(rows.map((r) => r.tablename)).toEqual(expected);
    expect(await q("select tablename from pg_tables where schemaname='public' and not rowsecurity")).toEqual([]);
  });
});
