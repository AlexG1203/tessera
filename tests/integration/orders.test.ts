import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "pg";
import { closePool, q } from "../helpers/db";
import { runConcurrently } from "../helpers/concurrency";
import { Fixtures, idemKey, payEvent, rpc, startOrder, type World } from "../helpers/commerce";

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

const tierRow = async (w: World) => (await q<{ sold: number; held: number }>("select quantity_sold sold, tier_held(id) held from ticket_types where id=$1", [w.tier]))[0]!;
const order = async (id: string) => (await q<any>("select * from orders where id=$1", [id]))[0];
const payment = async (id: string) => (await q<any>("select * from payments where id=$1", [id]))[0];
const tickets = async (orderId: string) => q<any>("select t.* from tickets t join order_items oi on oi.id=t.order_item_id where oi.order_id=$1", [orderId]);

describe("create_order — server-side totals", () => {
  it("builds the order from DB prices and the fee formula: face 28.00 x1 -> 29.52", async () => {
    const w = await fx.world({ price: 2800 });
    const c = await conn();
    const s = await startOrder(c, w, 0, 1);
    expect(s.order.order).toMatchObject({ status: "pending", subtotal_cents: 2800, fee_cents: 152, discount_cents: 0, total_cents: 2952, currency: "EUR" });
    expect(s.order.payment).toMatchObject({ status: "requires_payment", attempt_no: 1, amount_cents: 2952, provider: "mock" });
    expect(s.order.replayed).toBe(false);
  });

  it("3 tickets: subtotal, fees and total are multiplied per ticket", async () => {
    const w = await fx.world({ price: 2800 });
    const s = await startOrder(await conn(), w, 0, 3);
    expect(s.order.order).toMatchObject({ subtotal_cents: 8400, fee_cents: 456, total_cents: 8856 });
    const items = await q<any>("select * from order_items where order_id=$1", [s.orderId]);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ quantity: 3, unit_price_cents: 2800, unit_fee_cents: 152 });
  });

  it("the price is locked for the hold: a later price change does not alter an order created after it... but the snapshot is what was true at creation", async () => {
    const w = await fx.world({ price: 2800 });
    const c = await conn();
    const hold = await rpc<any>(c, "reserve_inventory", w.users[0], w.tier, 1, 600);
    await q("update ticket_types set price_cents = 3000 where id=$1", [w.tier]); // organizer edits before order creation
    const o = await rpc<any>(c, "create_order", w.users[0], idemKey(), hold.hold_id, "mock", null, null);
    expect(o.order.total_cents).toBe(3000 + 160); // price at creation time, never a client-supplied number
  });

  it("refuses a hold that belongs to another user (404, no existence leak)", async () => {
    const w = await fx.world({ users: 2 });
    const c = await conn();
    const hold = await rpc<any>(c, "reserve_inventory", w.users[0], w.tier, 1, 600);
    await expect(rpc(c, "create_order", w.users[1], idemKey(), hold.hold_id, "mock", null, null)).rejects.toMatchObject({ message: "hold_not_found", code: "TS404" });
  });

  it("refuses an expired hold and a missing/short idempotency key", async () => {
    const w = await fx.world();
    const c = await conn();
    const hold = await rpc<any>(c, "reserve_inventory", w.users[0], w.tier, 1, 600);
    await expect(rpc(c, "create_order", w.users[0], "short", hold.hold_id, "mock", null, null)).rejects.toMatchObject({ message: "idempotency_key_required", code: "TS400" });
    await q("update inventory_holds set expires_at = now() - interval '1 second' where id=$1", [hold.hold_id]);
    await expect(rpc(c, "create_order", w.users[0], idemKey(), hold.hold_id, "mock", null, null)).rejects.toMatchObject({ message: "hold_expired" });
  });

  it("a second order for the same hold (different key) is refused with the existing order id", async () => {
    const w = await fx.world();
    const c = await conn();
    const s = await startOrder(c, w);
    await expect(rpc(c, "create_order", w.users[0], idemKey(), s.hold.hold_id, "mock", null, null)).rejects.toMatchObject({ message: "order_exists_for_hold", detail: s.orderId });
  });
});

describe("T4 — idempotent order creation", () => {
  it("same key twice: one order, one payment, second call is flagged as a replay", async () => {
    const w = await fx.world();
    const c = await conn();
    const hold = await rpc<any>(c, "reserve_inventory", w.users[0], w.tier, 1, 600);
    const key = idemKey();
    const a = await rpc<any>(c, "create_order", w.users[0], key, hold.hold_id, "mock", null, null);
    const b = await rpc<any>(c, "create_order", w.users[0], key, hold.hold_id, "mock", null, null);
    expect(b.replayed).toBe(true);
    expect(b.order.id).toBe(a.order.id);
    expect(b.payment.id).toBe(a.payment.id);
    expect((await q("select 1 from orders where hold_id=$1", [hold.hold_id])).length).toBe(1);
    expect((await q("select 1 from payments where order_id=$1", [a.order.id])).length).toBe(1);
  });

  it("20 CONCURRENT calls with one key: still exactly one order and one payment", async () => {
    const w = await fx.world();
    const c = await conn();
    const hold = await rpc<any>(c, "reserve_inventory", w.users[0], w.tier, 2, 600);
    const key = idemKey();
    const results = await runConcurrently(20, (cc) => rpc<any>(cc, "create_order", w.users[0], key, hold.hold_id, "mock", null, null));
    expect(results.every((r) => r.status === "fulfilled")).toBe(true);
    const ids = new Set(results.map((r) => (r as PromiseFulfilledResult<any>).value.order.id));
    expect(ids.size).toBe(1);
    expect((await q("select 1 from orders where hold_id=$1", [hold.hold_id])).length).toBe(1);
    expect((await q("select 1 from payments where order_id=$1", [[...ids][0]])).length).toBe(1);
  });

  it("same key reused for a DIFFERENT hold is rejected", async () => {
    const w = await fx.world({ total: 20 });
    const c = await conn();
    const key = idemKey();
    const h1 = await rpc<any>(c, "reserve_inventory", w.users[0], w.tier, 1, 600);
    await rpc(c, "create_order", w.users[0], key, h1.hold_id, "mock", null, null);
    const h2 = await rpc<any>(c, "reserve_inventory", w.users[0], w.tier, 1, 600); // replaces h1 -> new hold
    await expect(rpc(c, "create_order", w.users[0], key, h2.hold_id, "mock", null, null)).rejects.toMatchObject({ message: "idempotency_key_reused" });
  });

  it("the same key by two different users creates two independent orders", async () => {
    const w = await fx.world({ users: 2, total: 20 });
    const c = await conn();
    const key = idemKey();
    const ha = await rpc<any>(c, "reserve_inventory", w.users[0], w.tier, 1, 600);
    const hb = await rpc<any>(c, "reserve_inventory", w.users[1], w.tier, 1, 600);
    const a = await rpc<any>(c, "create_order", w.users[0], key, ha.hold_id, "mock", null, null);
    const b = await rpc<any>(c, "create_order", w.users[1], key, hb.hold_id, "mock", null, null);
    expect(a.order.id).not.toBe(b.order.id);
  });
});

describe("payment succeeded — normal path", () => {
  it("begin_payment protects the item; success consumes it, sells the tickets and issues them once", async () => {
    const w = await fx.world({ total: 10 });
    const c = await conn();
    const s = await startOrder(c, w, 0, 2);
    const bp = await rpc<any>(c, "begin_payment", s.user, s.orderId, s.paymentId, 600);
    expect(new Date(bp.protected_until).getTime()).toBeGreaterThan(Date.now() + 590_000);
    expect((await payment(s.paymentId)).status).toBe("processing");

    const r = await payEvent(c, "payment_succeeded", { id: s.paymentId, amount: 2 * 2952 });
    expect(r.status).toBe("paid");
    expect(await order(s.orderId)).toMatchObject({ status: "paid" });
    expect((await order(s.orderId)).paid_at).not.toBeNull();
    expect((await payment(s.paymentId)).status).toBe("succeeded");
    const t = await tickets(s.orderId);
    expect(t).toHaveLength(2);
    expect(t.every((x) => x.status === "valid" && x.owner_id === s.user && x.credential_version === 1)).toBe(true);
    expect(new Set(t.map((x) => x.code)).size).toBe(2);
    expect(await tierRow(w)).toEqual({ sold: 2, held: 0 }); // consumed: no longer "held", now "sold"
    expect((await q<any>("select status from inventory_holds where id=$1", [s.hold.hold_id]))[0].status).toBe("consumed");
    expect((await q<any>("select status from inventory_hold_items where id=$1", [s.hold.item_id]))[0].status).toBe("consumed");
  });

  it("a payment event with the wrong amount changes nothing and is audited (I-04)", async () => {
    const w = await fx.world();
    const c = await conn();
    const s = await startOrder(c, w);
    const r = await payEvent(c, "payment_succeeded", { id: s.paymentId, amount: 1 });
    expect(r.status).toBe("amount_mismatch");
    expect((await order(s.orderId)).status).toBe("pending");
    expect(await tickets(s.orderId)).toHaveLength(0);
    expect((await q("select 1 from audit_log where action='payment.amount_mismatch' and entity_id=$1", [s.paymentId])).length).toBe(1);
  });

  it("begin_payment is idempotent and refused for another user's order", async () => {
    const w = await fx.world({ users: 2 });
    const c = await conn();
    const s = await startOrder(c, w);
    await rpc(c, "begin_payment", s.user, s.orderId, s.paymentId, 600);
    await rpc(c, "begin_payment", s.user, s.orderId, s.paymentId, 600); // no error
    await expect(rpc(c, "begin_payment", w.users[1], s.orderId, s.paymentId, 600)).rejects.toMatchObject({ message: "order_not_found", code: "TS404" });
  });

  it("begin_payment after the hold expired is refused (the client must not call the provider)", async () => {
    const w = await fx.world();
    const c = await conn();
    const s = await startOrder(c, w);
    await q("update inventory_holds set expires_at = now() - interval '1 second' where id=$1", [s.hold.hold_id]);
    await expect(rpc(c, "begin_payment", s.user, s.orderId, s.paymentId, 600)).rejects.toMatchObject({ message: "hold_expired" });
  });
});

describe("T2 — duplicate and out-of-order webhooks", () => {
  it("the same event delivered twice: one set of tickets, second is a duplicate", async () => {
    const w = await fx.world();
    const c = await conn();
    const s = await startOrder(c, w, 0, 2);
    const id = `test-evt-dup-${Date.now()}`;
    const a = await payEvent(c, "payment_succeeded", { id: s.paymentId, amount: 2 * 2952 }, { eventId: id });
    const b = await payEvent(c, "payment_succeeded", { id: s.paymentId, amount: 2 * 2952 }, { eventId: id });
    expect(a.status).toBe("paid");
    expect(b.status).toBe("duplicate");
    expect(await tickets(s.orderId)).toHaveLength(2);
    expect((await tierRow(w)).sold).toBe(2);
  });

  it("two DIFFERENT event ids for the same payment (Stripe can resend): still one set of tickets", async () => {
    const w = await fx.world();
    const c = await conn();
    const s = await startOrder(c, w, 0, 1);
    await payEvent(c, "payment_succeeded", { id: s.paymentId, amount: 2952 });
    const again = await payEvent(c, "payment_succeeded", { id: s.paymentId, amount: 2952 });
    expect(again.status).toBe("noop");
    expect(await tickets(s.orderId)).toHaveLength(1);
    expect((await tierRow(w)).sold).toBe(1);
  });

  it("20 CONCURRENT deliveries of one event: exactly one effect", async () => {
    const w = await fx.world();
    const c = await conn();
    const s = await startOrder(c, w, 0, 2);
    const id = `test-evt-conc-${Date.now()}`;
    const results = await runConcurrently(20, (cc) => payEvent(cc, "payment_succeeded", { id: s.paymentId, amount: 2 * 2952 }, { eventId: id }));
    expect(results.every((r) => r.status === "fulfilled")).toBe(true);
    const statuses = results.map((r) => (r as PromiseFulfilledResult<any>).value.status);
    expect(statuses.filter((x) => x === "paid")).toHaveLength(1);
    expect(statuses.filter((x) => x === "duplicate")).toHaveLength(19);
    expect(await tickets(s.orderId)).toHaveLength(2);
    expect((await tierRow(w)).sold).toBe(2);
  });

  it("payment_failed arriving AFTER payment_succeeded is ignored: the order stays paid", async () => {
    const w = await fx.world();
    const c = await conn();
    const s = await startOrder(c, w);
    await payEvent(c, "payment_succeeded", { id: s.paymentId, amount: 2952 });
    const r = await payEvent(c, "payment_failed", { id: s.paymentId }, { failure: "card_declined" });
    expect(r.status).toBe("noop");
    expect((await order(s.orderId)).status).toBe("paid");
    expect((await payment(s.paymentId)).status).toBe("succeeded");
    expect(await tickets(s.orderId)).toHaveLength(1);
  });

  it("payment_failed THEN payment_succeeded (cancel-vs-confirm race): the provider-confirmed success wins, once", async () => {
    const w = await fx.world();
    const c = await conn();
    const s = await startOrder(c, w);
    await payEvent(c, "payment_failed", { id: s.paymentId }, { failure: "canceled" });
    expect((await payment(s.paymentId)).status).toBe("failed");
    const r = await payEvent(c, "payment_succeeded", { id: s.paymentId, amount: 2952 });
    expect(r.status).toBe("paid");
    expect(await tickets(s.orderId)).toHaveLength(1);
  });

  it("payment_processing arriving after success is ignored", async () => {
    const w = await fx.world();
    const c = await conn();
    const s = await startOrder(c, w);
    await payEvent(c, "payment_succeeded", { id: s.paymentId, amount: 2952 });
    const r = await payEvent(c, "payment_processing", { id: s.paymentId });
    expect(r.status).toBe("noop");
    expect((await payment(s.paymentId)).status).toBe("succeeded");
  });

  it("a failure inside the function rolls back the idempotency record too (atomicity, R-13)", async () => {
    const w = await fx.world();
    const c = await conn();
    const s = await startOrder(c, w);
    const id = `test-evt-atomic-${Date.now()}`;
    await c.query("begin");
    await payEvent(c, "payment_succeeded", { id: s.paymentId, amount: 2952 }, { eventId: id });
    await c.query("rollback"); // simulate a crash after the work but before commit
    expect(await q("select 1 from webhook_events where event_id=$1", [id])).toHaveLength(0);
    expect((await order(s.orderId)).status).toBe("pending");
    expect(await tickets(s.orderId)).toHaveLength(0);
    const retry = await payEvent(c, "payment_succeeded", { id: s.paymentId, amount: 2952 }, { eventId: id });
    expect(retry.status).toBe("paid"); // the provider's retry works cleanly
  });
});

describe("failed payment keeps the order pending (R-03) and allows retry", () => {
  it("payment_failed: payment failed, order STILL pending, hold still active; a new attempt can succeed", async () => {
    const w = await fx.world();
    const c = await conn();
    const s = await startOrder(c, w);
    await rpc(c, "begin_payment", s.user, s.orderId, s.paymentId, 600);
    await payEvent(c, "payment_failed", { id: s.paymentId }, { failure: "card_declined" });
    expect(await payment(s.paymentId)).toMatchObject({ status: "failed", failure_code: "card_declined" });
    expect((await order(s.orderId)).status).toBe("pending");
    expect((await tierRow(w)).held).toBe(1); // stock still reserved for the retry
    const att = await rpc<any>(c, "create_payment_attempt", s.user, s.orderId, idemKey(), "mock");
    expect(att.payment.attempt_no).toBe(2);
    const r = await payEvent(c, "payment_succeeded", { id: att.payment.id, amount: 2952 });
    expect(r.status).toBe("paid");
    expect(await tickets(s.orderId)).toHaveLength(1);
  });

  it("a failure of an OLD attempt does not disturb a newer one", async () => {
    const w = await fx.world();
    const c = await conn();
    const s = await startOrder(c, w);
    await payEvent(c, "payment_failed", { id: s.paymentId }, { failure: "card_declined" });
    const att = await rpc<any>(c, "create_payment_attempt", s.user, s.orderId, idemKey(), "mock");
    await rpc(c, "begin_payment", s.user, s.orderId, att.payment.id, 600);
    await payEvent(c, "payment_failed", { id: s.paymentId }, { failure: "late-old-attempt" }); // old attempt fails again
    expect((await payment(att.payment.id)).status).toBe("processing");
    expect((await tierRow(w)).held).toBe(1);
  });

  it("create_payment_attempt is idempotent per key and refused after the order is paid", async () => {
    const w = await fx.world();
    const c = await conn();
    const s = await startOrder(c, w);
    await payEvent(c, "payment_failed", { id: s.paymentId });
    const key = idemKey();
    const a = await rpc<any>(c, "create_payment_attempt", s.user, s.orderId, key, "mock");
    const b = await rpc<any>(c, "create_payment_attempt", s.user, s.orderId, key, "mock");
    expect(b.payment.id).toBe(a.payment.id);
    await payEvent(c, "payment_succeeded", { id: a.payment.id, amount: 2952 });
    await expect(rpc(c, "create_payment_attempt", s.user, s.orderId, idemKey(), "mock")).rejects.toMatchObject({ message: "already_paid" });
  });
});

describe("T3 — payment arrives after the hold item was released", () => {
  const expire = async (c: Client, holdId: string) => {
    await q("update inventory_holds set expires_at = now() - interval '1 second' where id=$1", [holdId]);
    await rpc(c, "expire_holds", 200);
  };

  it("(a) stock still available: re-reserved in the same transaction, order paid with note late_confirmed", async () => {
    const w = await fx.world({ total: 10 });
    const c = await conn();
    const s = await startOrder(c, w, 0, 2);
    await expire(c, s.hold.hold_id);
    expect((await order(s.orderId)).status).toBe("expired");
    expect((await tierRow(w)).held).toBe(0);
    const r = await payEvent(c, "payment_succeeded", { id: s.paymentId, amount: 2 * 2952 });
    expect(r.status).toBe("late_confirmed");
    expect(await order(s.orderId)).toMatchObject({ status: "paid", note: "late_confirmed" });
    expect(await tickets(s.orderId)).toHaveLength(2);
    expect(await tierRow(w)).toEqual({ sold: 2, held: 0 });
  });

  it("(b) no stock left: order becomes refund_required, NO tickets, a refund is queued, sold is untouched", async () => {
    const w = await fx.world({ total: 4, users: 2 });
    const c = await conn();
    const a = await startOrder(c, w, 0, 3);
    await expire(c, a.hold.hold_id);
    const b = await startOrder(c, w, 1, 3); // another buyer takes the freed stock
    await payEvent(c, "payment_succeeded", { id: b.paymentId, amount: 3 * 2952 });
    const r = await payEvent(c, "payment_succeeded", { id: a.paymentId, amount: 3 * 2952 });
    expect(r.status).toBe("refund_required");
    expect(await order(a.orderId)).toMatchObject({ status: "refund_required", note: "late_payment_no_stock" });
    expect(await tickets(a.orderId)).toHaveLength(0);
    const refunds = await q<any>("select * from refunds where order_id=$1", [a.orderId]);
    expect(refunds).toHaveLength(1);
    expect(refunds[0]).toMatchObject({ reason: "late_payment_no_stock", status: "queued", amount_cents: 3 * 2952, payment_id: a.paymentId });
    expect((await tierRow(w)).sold).toBe(3); // only B's tickets are sold
    expect((await q("select 1 from audit_log where action='refund.queued' and entity_id=$1", [refunds[0].id])).length).toBe(1);
  });

  it("(c) clock-expired but NOT swept: success never consumes stock another buyer already reserved", async () => {
    const w = await fx.world({ total: 3, users: 2 });
    const c = await conn();
    const a = await startOrder(c, w, 0, 3);
    await q("update inventory_holds set expires_at = now() - interval '1 second' where id=$1", [a.hold.hold_id]); // NO sweep run
    expect((await tierRow(w)).held).toBe(0); // effective-hold rule: already free
    const b = await rpc<any>(c, "reserve_inventory", w.users[1], w.tier, 3, 600); // B takes all 3 seats
    const r = await payEvent(c, "payment_succeeded", { id: a.paymentId, amount: 3 * 2952 });
    expect(r.status).toBe("refund_required"); // must NOT steal B's reserved stock
    expect(await tickets(a.orderId)).toHaveLength(0);
    expect((await tierRow(w))).toEqual({ sold: 0, held: 3 }); // B's hold intact, nothing oversold
    expect(b.quantity).toBe(3);
  });

  it("(d) the tier was deactivated meanwhile: refund path", async () => {
    const w = await fx.world({ total: 10 });
    const c = await conn();
    const s = await startOrder(c, w, 0, 1);
    await expire(c, s.hold.hold_id);
    await q("update ticket_types set is_active=false where id=$1", [w.tier]);
    const r = await payEvent(c, "payment_succeeded", { id: s.paymentId, amount: 2952 });
    expect(r.status).toBe("refund_required");
    expect(await tickets(s.orderId)).toHaveLength(0);
  });

  it("an in-flight (protected) payment survives the expiry sweep and then completes normally (T6, single buyer)", async () => {
    const w = await fx.world({ total: 10 });
    const c = await conn();
    const s = await startOrder(c, w, 0, 1);
    await rpc(c, "begin_payment", s.user, s.orderId, s.paymentId, 600);
    await q("update inventory_holds set expires_at = now() - interval '1 second' where id=$1", [s.hold.hold_id]);
    const sweep = await rpc<any>(c, "expire_holds", 200);
    expect(sweep.released_items).toBe(0);
    expect((await tierRow(w)).held).toBe(1); // still protected
    const r = await payEvent(c, "payment_succeeded", { id: s.paymentId, amount: 2952 });
    expect(r.status).toBe("paid"); // normal path, not late
    expect((await order(s.orderId)).note).toBeNull();
  });

  it("once protection lapses the item is released and a later success follows the late rule", async () => {
    const w = await fx.world({ total: 10 });
    const c = await conn();
    const s = await startOrder(c, w, 0, 1);
    await rpc(c, "begin_payment", s.user, s.orderId, s.paymentId, 600);
    await q("update inventory_holds set expires_at = now() - interval '1 second' where id=$1", [s.hold.hold_id]);
    await q("update inventory_hold_items set protected_until = now() - interval '1 second' where id=$1", [s.hold.item_id]);
    await rpc(c, "expire_holds", 200);
    expect((await order(s.orderId)).status).toBe("expired");
    const r = await payEvent(c, "payment_succeeded", { id: s.paymentId, amount: 2952 });
    expect(r.status).toBe("late_confirmed");
  });

  it("a second successful payment on an already-paid order is refunded as duplicate_payment; the order is untouched", async () => {
    const w = await fx.world();
    const c = await conn();
    const s = await startOrder(c, w);
    await payEvent(c, "payment_failed", { id: s.paymentId });
    const att2 = await rpc<any>(c, "create_payment_attempt", s.user, s.orderId, idemKey(), "mock");
    await payEvent(c, "payment_succeeded", { id: att2.payment.id, amount: 2952 });
    const r = await payEvent(c, "payment_succeeded", { id: s.paymentId, amount: 2952 }); // the old attempt ALSO succeeds
    expect(r.status).toBe("duplicate_payment");
    expect((await order(s.orderId)).status).toBe("paid");
    expect(await tickets(s.orderId)).toHaveLength(1);
    const refunds = await q<any>("select * from refunds where order_id=$1", [s.orderId]);
    expect(refunds).toHaveLength(1);
    expect(refunds[0]).toMatchObject({ reason: "duplicate_payment", payment_id: s.paymentId });
  });

  it("T12-lite: once an order is paid, no tier or hold counter changes on replays", async () => {
    const w = await fx.world();
    const c = await conn();
    const s = await startOrder(c, w, 0, 2);
    await payEvent(c, "payment_succeeded", { id: s.paymentId, amount: 2 * 2952 });
    const before = await tierRow(w);
    for (let i = 0; i < 3; i++) await payEvent(c, "payment_succeeded", { id: s.paymentId, amount: 2 * 2952 });
    expect(await tierRow(w)).toEqual(before);
  });
});

describe("abandoning and expiring orders", () => {
  it("fail_order (buyer walks away) frees the stock and marks the order failed; payment failed", async () => {
    const w = await fx.world();
    const c = await conn();
    const s = await startOrder(c, w, 0, 2);
    const r = await rpc<any>(c, "fail_order", s.user, s.orderId);
    expect(r.released).toBe(true);
    expect((await order(s.orderId)).status).toBe("failed");
    expect((await payment(s.paymentId)).status).toBe("failed");
    expect((await tierRow(w)).held).toBe(0);
  });

  it("fail_order is refused while a payment is processing (the buyer cannot cancel mid-payment)", async () => {
    const w = await fx.world();
    const c = await conn();
    const s = await startOrder(c, w);
    await rpc(c, "begin_payment", s.user, s.orderId, s.paymentId, 600);
    await expect(rpc(c, "fail_order", s.user, s.orderId)).rejects.toMatchObject({ message: "payment_in_progress" });
  });

  it("the expiry sweep marks an unpaid pending order expired and its payment failed", async () => {
    const w = await fx.world();
    const c = await conn();
    const s = await startOrder(c, w);
    await q("update inventory_holds set expires_at = now() - interval '1 second' where id=$1", [s.hold.hold_id]);
    await rpc(c, "expire_holds", 200);
    expect((await order(s.orderId)).status).toBe("expired");
    expect(await payment(s.paymentId)).toMatchObject({ status: "failed", failure_code: "hold_expired" });
    await rpc(c, "expire_holds", 200); // running the sweep again is harmless
    expect((await order(s.orderId)).status).toBe("expired");
  });
});
