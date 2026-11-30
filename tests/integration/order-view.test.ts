import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "pg";
import { closePool, q } from "../helpers/db";
import { Fixtures, idemKey, payEvent, rpc, startOrder } from "../helpers/commerce";

/**
 * get_order_view and expire_order_if_due: the one read the order page polls, and the word (`ui_state`) it switches on.
 * Every state in the plan's table (section 21.5, endpoint 7) is produced here by driving the REAL functions.
 */
const fx = new Fixtures();
const clients: Client[] = [];
async function conn() {
  const c = new Client({ connectionString: process.env.SUPABASE_DB_URL });
  await c.connect();
  clients.push(c);
  return c;
}
const view = (c: Client, user: string, order: string) => rpc<any>(c, "get_order_view", user, order);
/** Move this connection's clock forward (the hold deadline is measured by app_now()). */
const at = (c: Client, iso: string) => c.query("select set_config('app.now_override', $1, false)", [iso]);
const later = (seconds: number) => new Date(Date.now() + seconds * 1000).toISOString();

beforeAll(async () => {
  await q("insert into app_settings values ('environment','local') on conflict (key) do update set value=excluded.value");
});
afterAll(async () => {
  await Promise.all(clients.map((c) => c.end().catch(() => undefined)));
  await fx.cleanup();
  await closePool();
});

describe("get_order_view: ui_state for every stage of a payment", () => {
  it("a fresh order is awaiting_payment, with money, items and a countdown", async () => {
    const w = await fx.world({ price: 2800 });
    const c = await conn();
    const s = await startOrder(c, w, 0, 2);
    const v = await view(c, s.user, s.orderId);
    expect(v.ui_state).toBe("awaiting_payment");
    expect(v.order).toMatchObject({ status: "pending", total_cents: 5904, subtotal_cents: 5600, fee_cents: 304 });
    expect(v.items).toEqual([{ tier: "General", quantity: 2, unit_price_cents: 2800, unit_fee_cents: 152 }]);
    expect(v.payment).toMatchObject({ status: "requires_payment", attempt_no: 1 });
    expect(v.tickets).toEqual([]);
    expect(v.refund).toBeNull();
    expect(Date.parse(v.pay_until)).toBeGreaterThan(Date.parse(v.server_now));
  });

  it("begin_payment then a processing event reads as confirming", async () => {
    const w = await fx.world();
    const c = await conn();
    const s = await startOrder(c, w);
    await rpc(c, "begin_payment", s.user, s.orderId, s.paymentId, 600);
    expect((await view(c, s.user, s.orderId)).ui_state).toBe("confirming");
  });

  it("success reads as paid and lists the tickets with their codes", async () => {
    const w = await fx.world();
    const c = await conn();
    const s = await startOrder(c, w, 0, 2);
    await payEvent(c, "payment_succeeded", { id: s.paymentId, amount: s.order.order.total_cents });
    const v = await view(c, s.user, s.orderId);
    expect(v.ui_state).toBe("paid");
    expect(v.tickets).toHaveLength(2);
    expect(v.tickets[0].code).toMatch(/^TSR-[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}$/);
    expect(v.tickets.map((t: any) => t.seq)).toEqual([1, 2]);
    expect(v.order.paid_at).not.toBeNull();
  });

  it("a failed attempt while the hold is alive reads as payment_failed, and a new attempt returns to awaiting_payment", async () => {
    const w = await fx.world();
    const c = await conn();
    const s = await startOrder(c, w);
    await payEvent(c, "payment_failed", { id: s.paymentId }, { failure: "card_declined" });
    const failed = await view(c, s.user, s.orderId);
    expect(failed.ui_state).toBe("payment_failed");
    expect(failed.payment.failure_code).toBe("card_declined");
    await rpc(c, "create_payment_attempt", s.user, s.orderId, idemKey(), "mock");
    const again = await view(c, s.user, s.orderId);
    expect(again.ui_state).toBe("awaiting_payment");
    expect(again.payment.attempt_no).toBe(2);
  });

  it("the buyer abandoning checkout reads as abandoned", async () => {
    const w = await fx.world();
    const c = await conn();
    const s = await startOrder(c, w);
    await rpc(c, "fail_order", s.user, s.orderId);
    expect((await view(c, s.user, s.orderId)).ui_state).toBe("abandoned");
  });
});

describe("lazy expiry: correctness never depends on the scheduler", () => {
  it("an overdue unpaid order reads as expired the moment it is read, and its seats are free again", async () => {
    const w = await fx.world({ total: 5 });
    const c = await conn();
    const s = await startOrder(c, w, 0, 3);
    expect((await q<any>("select tier_held($1) h", [w.tier]))[0].h).toBe(3);
    await at(c, later(601)); // 10 minutes and a second on
    const v = await view(c, s.user, s.orderId);
    expect(v.ui_state).toBe("expired");
    expect(v.order.status).toBe("expired");
    expect(v.payment.status).toBe("failed");
    expect((await q<any>("select tier_held($1) h", [w.tier]))[0].h).toBe(0);
    // and they can really be bought again: the whole stock (5) is reservable by someone else
    const again = await rpc<any>(c, "reserve_inventory", w.users[1]!, w.tier, 5, 600);
    expect(again.quantity).toBe(5);
  });

  it("a payment in flight is PROTECTED: the order is not expired out from under it", async () => {
    const w = await fx.world();
    const c = await conn();
    const s = await startOrder(c, w);
    await rpc(c, "begin_payment", s.user, s.orderId, s.paymentId, 3600); // protected for an hour
    await at(c, later(601)); // the 10 minute hold deadline has passed; the protection has not
    const v = await view(c, s.user, s.orderId);
    expect(v.ui_state).toBe("confirming");
    expect(v.order.status).toBe("pending");
    // the countdown shown to the buyer is the LATER of the two deadlines (the protection), not the lapsed hold
    expect(Date.parse(v.pay_until)).toBeGreaterThan(Date.parse(v.server_now));
    expect((await q<any>("select tier_held($1) h", [w.tier]))[0].h).toBe(1); // the seat is still held
  });

  it("...but protection is not forever: once it lapses too, the order expires", async () => {
    const w = await fx.world();
    const c = await conn();
    const s = await startOrder(c, w);
    await rpc(c, "begin_payment", s.user, s.orderId, s.paymentId, 600);
    await at(c, later(1300)); // past the hold deadline AND the 10 minute protection
    const v = await view(c, s.user, s.orderId);
    expect(v.ui_state).toBe("expired");
    expect((await q<any>("select tier_held($1) h", [w.tier]))[0].h).toBe(0);
  });

  it("success that arrives after expiry is a LATE payment: seats re-reserved when they still exist", async () => {
    const w = await fx.world({ total: 5 });
    const c = await conn();
    const s = await startOrder(c, w, 0, 2);
    await at(c, later(700));
    expect((await view(c, s.user, s.orderId)).ui_state).toBe("expired");
    await payEvent(c, "payment_succeeded", { id: s.paymentId, amount: s.order.order.total_cents });
    const v = await view(c, s.user, s.orderId);
    expect(v.ui_state).toBe("late_confirmed");
    expect(v.tickets).toHaveLength(2);
  });

  it("success after expiry with the seats gone is refund_in_progress, with a queued refund and NO tickets", async () => {
    const w = await fx.world({ total: 1, users: 2 });
    const c = await conn();
    const a = await startOrder(c, w, 0, 1);
    await at(c, later(700));
    expect((await view(c, a.user, a.orderId)).ui_state).toBe("expired");
    // someone else takes the only ticket
    await q("update ticket_types set quantity_sold = quantity_total where id = $1", [w.tier]);
    await payEvent(c, "payment_succeeded", { id: a.paymentId, amount: a.order.order.total_cents });
    const v = await view(c, a.user, a.orderId);
    expect(v.ui_state).toBe("refund_in_progress");
    expect(v.tickets).toEqual([]);
    expect(v.refund).toMatchObject({ status: "queued", reason: "late_payment_no_stock", amount_cents: a.order.order.total_cents });
  });
});

describe("ownership", () => {
  it("another user, an unknown id and a random uuid all get the same order_not_found (no existence leak)", async () => {
    const w = await fx.world({ users: 2 });
    const c = await conn();
    const s = await startOrder(c, w, 0);
    const other = w.users[1]!;
    for (const [user, order] of [[other, s.orderId], [s.user, "00000000-0000-0000-0000-000000000000"], [other, "00000000-0000-0000-0000-000000000000"]] as const) {
      const r = await c.query("select public.get_order_view($1,$2)", [user, order]).then(() => null, (e) => e);
      expect(r?.message).toBe("order_not_found");
      expect(r?.code).toBe("TS404");
    }
  });

  it("the view is not callable by the API roles at all (the route authenticates, then calls it as service role)", async () => {
    const c = await conn();
    for (const role of ["anon", "authenticated"]) {
      await c.query(`set role ${role}`);
      const r = await c.query("select public.get_order_view('00000000-0000-0000-0000-000000000000','00000000-0000-0000-0000-000000000000')").then(() => null, (e) => e);
      await c.query("reset role");
      expect(r?.code, role).toBe("42501");
      const r2 = await c.query(`set role ${role}`).then(() => c.query("select public.expire_order_if_due('00000000-0000-0000-0000-000000000000')")).then(() => null, (e) => e);
      await c.query("reset role");
      expect(r2?.code, role).toBe("42501");
    }
  });
});
