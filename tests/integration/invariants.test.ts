import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "pg";
import { closePool, q } from "../helpers/db";
import { runConcurrently } from "../helpers/concurrency";
import { Fixtures, addStaff, idemKey, payEvent, rpc, startOrder } from "../helpers/commerce";

/**
 * invariant_violations() must be EMPTY after any realistic mix of operations (blueprint "critical invariants"),
 * and must actually DETECT corruption (so an empty result means something).
 */
const fx = new Fixtures();
const clients: Client[] = [];
async function conn() {
  const c = new Client({ connectionString: process.env.SUPABASE_DB_URL });
  await c.connect();
  clients.push(c);
  return c;
}
beforeAll(async () => {
  await q("insert into app_settings values ('environment','local') on conflict (key) do update set value=excluded.value");
});
afterAll(async () => {
  await Promise.all(clients.map((c) => c.end().catch(() => undefined)));
  await fx.cleanup();
  await closePool();
});
const violations = () => q<any>("select * from public.invariant_violations()");

describe("invariants hold after a realistic mix of operations", () => {
  it("holds, orders, late payments, refunds, scans and expiry leave zero violations", async () => {
    const w = await fx.world({ total: 12, users: 8 });
    const c = await conn();
    const staff = w.users[7]!;
    await addStaff(w.event, staff, "lead");

    const paid = await startOrder(c, w, 0, 2);                       // normal paid order
    await payEvent(c, "payment_succeeded", { id: paid.paymentId, amount: paid.order.order.total_cents });
    const failed = await startOrder(c, w, 1, 1);                      // payment fails then succeeds on a new attempt
    await payEvent(c, "payment_failed", { id: failed.paymentId });
    const retry = await rpc<any>(c, "create_payment_attempt", failed.user, failed.orderId, idemKey(), "mock");
    await payEvent(c, "payment_succeeded", { id: retry.payment.id, amount: retry.payment.amount_cents });
    const abandoned = await startOrder(c, w, 2, 1);                   // buyer walks away
    await rpc(c, "fail_order", abandoned.user, abandoned.orderId);
    const late = await startOrder(c, w, 3, 2);                        // late payment, stock available
    await q("update inventory_holds set expires_at = now() - interval '1 second' where id=$1", [late.hold.hold_id]);
    await rpc(c, "expire_holds", 200);
    await payEvent(c, "payment_succeeded", { id: late.paymentId, amount: late.order.order.total_cents });
    const refunded = await startOrder(c, w, 4, 1);                    // paid then refunded
    await payEvent(c, "payment_succeeded", { id: refunded.paymentId, amount: refunded.order.order.total_cents });
    await rpc(c, "request_refund", null, refunded.orderId, "requested");
    await c.query("select * from public.claim_refunds(20,10)");
    const ref = (await q<any>("select id from refunds where order_id=$1", [refunded.orderId]))[0];
    await rpc(c, "record_refund_result", ref.id, true, "re_1", null, false, 10);
    await rpc(c, "reserve_inventory", w.users[5], w.tier, 2, 600);   // an open hold
    // scan one of the paid tickets, twice
    const t = (await q<any>("select t.* from tickets t join order_items oi on oi.id=t.order_item_id where oi.order_id=$1 limit 1", [paid.orderId]))[0];
    await rpc(c, "check_in", staff, w.event, t.id, w.event, t.credential_version, "Main", "scan", null, true, 120);
    await rpc(c, "check_in", staff, w.event, t.id, w.event, t.credential_version, "Main", "scan", null, true, 120);

    expect(await violations()).toEqual([]);
  });

  it("a concurrent storm of reserve / release / pay / expire never breaks an invariant (small version of the lock-order stress test)", async () => {
    const w = await fx.world({ total: 5, users: 12 });
    const results = await runConcurrently(12, async (c, i) => {
      const user = w.users[i]!;
      try {
        const h = await rpc<any>(c, "reserve_inventory", user, w.tier, (i % 2) + 1, 600);
        if (i % 3 === 0) { await rpc(c, "release_hold", user, h.hold_id); return "released"; }
        const o = await rpc<any>(c, "create_order", user, idemKey(), h.hold_id, "mock", null, null);
        if (i % 3 === 1) { await payEvent(c, "payment_succeeded", { id: o.payment.id, amount: o.payment.amount_cents }); return "paid"; }
        await rpc(c, "expire_holds", 50);
        return "ordered";
      } catch (e) { return (e as Error).message; }
    });
    const outcomes = results.map((r) => (r as PromiseFulfilledResult<string>).value);
    expect(outcomes.some((o) => o === "deadlock detected")).toBe(false);
    expect(await violations()).toEqual([]);
    const [t] = await q<any>("select quantity_sold s, tier_held(id) h, quantity_total t from ticket_types where id=$1", [w.tier]);
    expect(t.s + t.h).toBeLessThanOrEqual(t.t);
  });
});

describe("the checker actually detects corruption (so 'empty' means something)", () => {
  async function corrupt(sql: string, params: unknown[], expectInvariant: string, undo: () => Promise<void>) {
    // Bypass the guards the way only a privileged writer could, then confirm the checker notices.
    await q("alter table ticket_types disable trigger user");
    await q("alter table orders disable trigger user");
    await q("alter table tickets disable trigger user");
    try {
      await q(sql, params);
      const v = await violations();
      expect(v.map((x) => x.invariant), JSON.stringify(v)).toContain(expectInvariant);
    } finally {
      await undo();
      await q("alter table ticket_types enable trigger user");
      await q("alter table orders enable trigger user");
      await q("alter table tickets enable trigger user");
    }
    expect(await violations()).toEqual([]);
  }

  it("I-01: an oversold tier is reported", async () => {
    const w = await fx.world({ total: 5 });
    await q("alter table ticket_types disable trigger user");
    try {
      await q("alter table ticket_types drop constraint ticket_types_sold_in_range");
      await q("update ticket_types set quantity_sold = 9 where id=$1", [w.tier]);
      expect((await violations()).map((x) => x.invariant)).toContain("I-01");
      await q("update ticket_types set quantity_sold = 0 where id=$1", [w.tier]);
    } finally {
      await q("alter table ticket_types add constraint ticket_types_sold_in_range check (quantity_sold between 0 and quantity_total)");
      await q("alter table ticket_types enable trigger user");
    }
    expect(await violations()).toEqual([]);
  });

  it("I-16: a sold counter that does not match the issued tickets is reported", async () => {
    const w = await fx.world({ total: 5 });
    await corrupt("update ticket_types set quantity_sold = 3 where id=$1", [w.tier], "I-16", async () => { await q("update ticket_types set quantity_sold = 0 where id=$1", [w.tier]); });
  });

  it("I-13: an order whose total does not add up is reported", async () => {
    const w = await fx.world({ total: 5 });
    const c = await conn();
    const s = await startOrder(c, w, 0, 1);
    await q("alter table orders drop constraint orders_total_identity");
    try {
      await corrupt("update orders set total_cents = total_cents + 1 where id=$1", [s.orderId], "I-13", async () => { await q("update orders set total_cents = total_cents - 1 where id=$1", [s.orderId]); });
    } finally {
      await q("alter table orders add constraint orders_total_identity check (total_cents = subtotal_cents + fee_cents - discount_cents)");
    }
  });

  it("I-03: a ticket for an order that was never paid is reported", async () => {
    const w = await fx.world({ total: 5 });
    const c = await conn();
    const s = await startOrder(c, w, 0, 1);
    const oi = (await q<any>("select id from order_items where order_id=$1", [s.orderId]))[0].id;
    await corrupt("insert into tickets (order_item_id,event_id,ticket_type_id,owner_id,attendee_name,code) values ($1,$2,$3,$4,'x',gen_ticket_code())", [oi, w.event, w.tier, s.user], "I-03", async () => { await q("delete from tickets where order_item_id=$1", [oi]); });
  });

  it("I-07: a ticket marked used with no entry record is reported", async () => {
    const w = await fx.world({ total: 5 });
    const c = await conn();
    const s = await startOrder(c, w, 0, 1);
    await payEvent(c, "payment_succeeded", { id: s.paymentId, amount: s.order.order.total_cents });
    const t = (await q<any>("select t.id from tickets t join order_items oi on oi.id=t.order_item_id where oi.order_id=$1", [s.orderId]))[0].id;
    await corrupt("update tickets set status='used' where id=$1", [t], "I-07", async () => { await q("alter table tickets disable trigger tickets_transition"); await q("update tickets set status='valid' where id=$1", [t]); await q("alter table tickets enable trigger tickets_transition"); });
  });
});
