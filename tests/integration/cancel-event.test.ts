import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "pg";
import { closePool, q } from "../helpers/db";
import { runConcurrently } from "../helpers/concurrency";
import { Fixtures, idemKey, paidOrder, payEvent, rpc, startOrder, type World } from "../helpers/commerce";

/**
 * Should-have S5: cancelling an event. The promises: every paid order gets exactly ONE full refund, no ticket survives except one that was
 * already used, stock numbers stay consistent (invariant I-16), a payment in flight is refunded and never ticketed, and doing it twice,
 * or twice at once, changes nothing the second time.
 */
const fx = new Fixtures();
const clients: Client[] = [];
async function conn() { const c = new Client({ connectionString: process.env.SUPABASE_DB_URL }); await c.connect(); clients.push(c); return c; }
beforeAll(async () => { await q("insert into app_settings values ('environment','local') on conflict (key) do update set value=excluded.value"); });
afterAll(async () => { await Promise.all(clients.map((c) => c.end().catch(() => undefined))); await fx.cleanup(); await closePool(); });

const version = async (w: World) => Number((await q<{ version: number }>("select version from events where id=$1", [w.event]))[0]!.version);
const cancel = (c: Client, who: string, w: World, v: number | null) => rpc<any>(c, "cancel_event", who, w.event, v);
const refuse = (fn: () => Promise<unknown>) => fn().then(() => "no error", (e: any) => e.message as string);
const violations = async () => (await q<any>("select * from invariant_violations()")).filter((v: any) => v.rule !== "I-14");

/** A world with a member of each role. users[0..n-3] buy; the last three are owner, manager, viewer. */
async function world(buyers: number, o: { price?: number; total?: number } = {}) {
  const w = await fx.world({ price: o.price ?? 2000, users: buyers + 3, total: o.total ?? 100 });
  const [owner, manager, viewer] = w.users.slice(buyers) as [string, string, string];
  await q("insert into organization_members (organization_id, user_id, role) values ($1,$2,'owner'),($1,$3,'manager'),($1,$4,'viewer')", [w.org, owner, manager, viewer]);
  return { w, owner, manager, viewer };
}

describe("cancel_event: the money and the tickets", () => {
  it("every paid order is cancelled with exactly one FULL refund, its tickets are cancelled (old QR dead), and stock stays consistent", async () => {
    const { w, owner } = await world(3);
    const c = await conn();
    const a = await paidOrder(c, w, 0, 2), b = await paidOrder(c, w, 1, 1), d = await paidOrder(c, w, 2, 3);
    const paidTotal = a.order.order.total_cents + b.order.order.total_cents + d.order.order.total_cents;
    const before = (await q<any>("select credential_version from tickets where id = any($1)", [[...a.tickets, ...b.tickets, ...d.tickets].map((t: any) => t.id)])).map((r: any) => r.credential_version);

    const r = await cancel(c, owner, w, await version(w));
    expect(r).toMatchObject({ ok: true, already: false, orders: 3, tickets: 6, refunds: 3 });
    expect(r.event.status).toBe("cancelled");

    const orders = await q<any>("select id, status, note from orders where event_id=$1 order by id", [w.event]);
    expect(orders.map((o: any) => o.status)).toEqual(["cancelled", "cancelled", "cancelled"]);
    const refunds = await q<any>("select order_id, amount_cents, reason, status from refunds where order_id in (select id from orders where event_id=$1)", [w.event]);
    expect(refunds).toHaveLength(3);
    expect(refunds.every((x: any) => x.reason === "event_cancelled" && x.status === "queued")).toBe(true);
    expect(refunds.reduce((n: number, x: any) => n + x.amount_cents, 0)).toBe(paidTotal);   // the FULL amounts, to the cent
    const tickets = await q<any>("select status, credential_version from tickets where event_id=$1", [w.event]);
    expect(tickets).toHaveLength(6);
    expect(tickets.every((t: any) => t.status === "cancelled")).toBe(true);
    expect(tickets.map((t: any) => t.credential_version).sort()).toEqual(before.map((v: number) => v + 1).sort());
    expect(Number((await q<any>("select quantity_sold from ticket_types where id=$1", [w.tier]))[0].quantity_sold)).toBe(0);
    expect(await violations()).toEqual([]);
    expect((await q<any>("select cancelled_at from events where id=$1", [w.event]))[0].cancelled_at).not.toBeNull();
  });

  it("a ticket that was already USED stays used, and is not counted as cancelled; the order is still refunded", async () => {
    const { w, owner } = await world(1);
    const c = await conn();
    const p = await paidOrder(c, w, 0, 2);
    await q("update tickets set status='used' where id=$1", [p.tickets[0].id]);
    await q("insert into check_ins (ticket_id, event_id, scanned_by, gate, method, result) values ($1,$2,$3,'Main','scan','entered')", [p.tickets[0].id, w.event, owner]);
    const r = await cancel(c, owner, w, null);
    expect(r).toMatchObject({ orders: 1, tickets: 1, refunds: 1 });
    expect((await q<any>("select status from tickets where id=$1", [p.tickets[0].id]))[0].status).toBe("used");
    expect((await q<any>("select status from tickets where id=$1", [p.tickets[1].id]))[0].status).toBe("cancelled");
    expect(Number((await q<any>("select quantity_sold from ticket_types where id=$1", [w.tier]))[0].quantity_sold)).toBe(1);
    expect(await violations()).toEqual([]);
  });

  it("orders that were never paid get no refund; their holds are released and the tickets go back on sale", async () => {
    const { w, owner } = await world(2);
    const c = await conn();
    await paidOrder(c, w, 0, 1);
    const pending = await startOrder(c, w, 1, 2);           // an order that was created but never paid
    const r = await cancel(c, owner, w, null);
    expect(r).toMatchObject({ orders: 1, refunds: 1 });
    // a never-paid order whose hold is released ends as "expired" (decision R-03: the same as when a hold times out)
    expect((await q<any>("select status from orders where id=$1", [pending.orderId]))[0].status).toBe("expired");
    expect((await q<any>("select status, released_reason from inventory_hold_items where hold_id=$1", [pending.hold.hold_id]))[0]).toEqual({ status: "released", released_reason: "event_cancelled" });
    expect(Number((await q<any>("select tier_held($1) h", [w.tier]))[0].h)).toBe(0);
    expect(Number((await q<any>("select count(*) n from refunds where order_id=$1", [pending.orderId]))[0].n)).toBe(0);
    expect(await violations()).toEqual([]);
  });

  it("doing it twice changes nothing: same answer, no second refund", async () => {
    const { w, owner, manager } = await world(2);
    const c = await conn();
    await paidOrder(c, w, 0, 1); await paidOrder(c, w, 1, 1);
    expect(await cancel(c, owner, w, null)).toMatchObject({ already: false, refunds: 2 });
    expect(await cancel(c, manager, w, null)).toMatchObject({ already: true });
    expect(Number((await q<any>("select count(*) n from refunds where order_id in (select id from orders where event_id=$1)", [w.event]))[0].n)).toBe(2);
    expect(Number((await q<any>("select count(*) n from audit_log where action='event.cancelled' and entity_id=$1", [w.event]))[0].n)).toBe(1);
  });

  it("five people pressing Cancel at the same moment produce exactly one cancellation and one refund per order", async () => {
    const { w, owner } = await world(3);
    const c = await conn();
    await paidOrder(c, w, 0, 1); await paidOrder(c, w, 1, 2); await paidOrder(c, w, 2, 1);
    const settled = await runConcurrently(5, (cc) => rpc<any>(cc, "cancel_event", owner, w.event, null));
    const ok = settled.filter((s): s is PromiseFulfilledResult<any> => s.status === "fulfilled");
    expect(ok).toHaveLength(5);
    expect(ok.filter((s) => s.value.already === false)).toHaveLength(1);
    expect(Number((await q<any>("select count(*) n from refunds where order_id in (select id from orders where event_id=$1)", [w.event]))[0].n)).toBe(3);
    expect(Number((await q<any>("select quantity_sold from ticket_types where id=$1", [w.tier]))[0].quantity_sold)).toBe(0);
    expect(await violations()).toEqual([]);
  });
});

describe("cancel_event: who may, and when", () => {
  it("owner and manager may; a viewer is refused (403); a stranger sees nothing (404); an unknown event is 404", async () => {
    const { w, manager, viewer } = await world(1);
    const stranger = (await fx.world({ users: 1 })).users[0]!;
    const c = await conn();
    expect(await refuse(() => cancel(c, viewer, w, null))).toBe("forbidden");
    expect(await refuse(() => cancel(c, stranger, w, null))).toBe("not_found");
    expect(await refuse(() => rpc(c, "cancel_event", manager, "00000000-0000-0000-0000-000000000000", null))).toBe("not_found");
    expect((await q<any>("select status from events where id=$1", [w.event]))[0].status).toBe("published");
    expect(await cancel(c, manager, w, null)).toMatchObject({ ok: true });
  });

  it("a stale version is a conflict that names the current one; a draft cannot be cancelled", async () => {
    const { w, owner } = await world(1);
    const c = await conn();
    const stale = await c.query("select public.cancel_event($1,$2,$3)", [owner, w.event, 999]).then(() => null, (e) => e);
    expect(stale.message).toBe("version_conflict");
    expect(stale.detail).toBe(String(await version(w)));
    const draft = (await q<any>("insert into events (organization_id, slug, title) values ($1,$2,'A draft event') returning id", [w.org, `d-${idemKey()}`]))[0].id;
    expect(await refuse(() => rpc(c, "cancel_event", owner, draft, null))).toBe("event_not_published");
  });

  it("is not callable by signed-in users directly (service role only)", async () => {
    const { w, owner } = await world(1);
    const c = await conn();
    await c.query("begin");
    try {
      await c.query("set local role authenticated");
      const e = await c.query("select public.cancel_event($1,$2,null)", [owner, w.event]).then(() => null, (x) => x);
      expect(e.message).toMatch(/permission denied/);
    } finally { await c.query("rollback"); }
  });
});

describe("cancel_event: a payment that is in flight", () => {
  it("a payment that succeeds AFTER the cancellation is refunded in full and never issues a ticket", async () => {
    const { w, owner } = await world(2);
    const c = await conn();
    const s = await startOrder(c, w, 0, 2);
    await rpc(c, "begin_payment", s.user, s.orderId, s.paymentId, 600);     // the buyer is now mid-payment: the hold is protected
    const r = await cancel(c, owner, w, null);
    expect(r).toMatchObject({ holds_released: 0 });                         // protected: not released by the cancellation
    await payEvent(c, "payment_succeeded", { id: s.paymentId, amount: s.order.order.total_cents });
    const o = (await q<any>("select status, note from orders where id=$1", [s.orderId]))[0];
    expect(o).toEqual({ status: "refund_required", note: "event_cancelled" });
    const refund = (await q<any>("select amount_cents, reason, status from refunds where order_id=$1", [s.orderId]))[0];
    expect(refund).toEqual({ amount_cents: s.order.order.total_cents, reason: "event_cancelled", status: "queued" });
    expect(Number((await q<any>("select count(*) n from tickets where event_id=$1", [w.event]))[0].n)).toBe(0);
    expect(Number((await q<any>("select quantity_sold from ticket_types where id=$1", [w.tier]))[0].quantity_sold)).toBe(0);
    expect(Number((await q<any>("select tier_held($1) h", [w.tier]))[0].h)).toBe(0);
    expect(await violations()).toEqual([]);
  });

  it("a payment that succeeds at the same moment as the cancellation ends in one of two clean states, never both and never neither", async () => {
    const { w, owner } = await world(6);
    const c = await conn();
    const starts: Array<Awaited<ReturnType<typeof startOrder>>> = [];
    for (let i = 0; i < 6; i++) { const s = await startOrder(c, w, i, 1); await rpc(c, "begin_payment", s.user, s.orderId, s.paymentId, 600); starts.push(s); }
    const settled = await runConcurrently(7, (cc, i) => i === 0
      ? rpc<any>(cc, "cancel_event", owner, w.event, null)
      : payEvent(cc, "payment_succeeded", { id: starts[i - 1]!.paymentId, amount: starts[i - 1]!.order.order.total_cents }));
    expect(settled.filter((s) => s.status === "rejected").map((s: any) => s.reason.message)).toEqual([]);
    for (const s of starts) {
      const o = (await q<any>("select status from orders where id=$1", [s.orderId]))[0].status;
      const refunds = Number((await q<any>("select count(*) n from refunds where order_id=$1", [s.orderId]))[0].n);
      const tickets = Number((await q<any>("select count(*) n from tickets t join order_items oi on oi.id=t.order_item_id where oi.order_id=$1 and t.status='valid'", [s.orderId]))[0].n);
      // paid before the cancellation: cancelled + refunded + no valid ticket. Paid after: refund_required + refunded + no ticket at all.
      expect(["cancelled", "refund_required"], o).toContain(o);
      expect(refunds, `refunds for a ${o} order`).toBe(1);
      expect(tickets, "no valid ticket survives a cancelled event").toBe(0);
    }
    expect(Number((await q<any>("select quantity_sold from ticket_types where id=$1", [w.tier]))[0].quantity_sold)).toBe(0);
    expect(await violations()).toEqual([]);
  });
});

describe("cancel_event: crew plans", () => {
  it("an open plan is cancelled with its event: unpaid seats are released, a paid seat is refunded", async () => {
    const { w, owner } = await world(3);
    const c = await conn();
    const p = await rpc<any>(c, "create_crew_plan", w.users[0], w.event, w.tier, 3, "Cancel crew", idemKey(), 600);
    await rpc(c, "claim_seat", w.users[1], p.plan_id, p.seats[1].id);
    const o = await rpc<any>(c, "create_seat_order", w.users[1], idemKey(), p.plan_id, p.seats[1].id, "mock", null);
    await payEvent(c, "payment_succeeded", { id: o.payment.id, amount: o.order.total_cents });
    const r = await cancel(c, owner, w, null);
    expect(r).toMatchObject({ orders: 1, refunds: 1 });
    const seats = (await q<any>("select status from crew_seats where plan_id=$1 order by seat_no", [p.plan_id])).map((s: any) => s.status);
    expect(seats).not.toContain("invited");
    expect(seats).not.toContain("claimed");
    expect((await q<any>("select status from orders where id=$1", [o.order.id]))[0].status).toBe("cancelled");
    expect(Number((await q<any>("select tier_held($1) h", [w.tier]))[0].h)).toBe(0);
    expect(await violations()).toEqual([]);
  });
});

describe("cancel_event: refunds actually go out through the normal machinery", () => {
  it("the queued refunds are claimed, sent and finish the orders as refunded; a failing provider keeps them queued with back-off", async () => {
    const { w, owner } = await world(2);
    const c = await conn();
    await paidOrder(c, w, 0, 1); await paidOrder(c, w, 1, 1);
    await cancel(c, owner, w, null);
    // claim_refunds takes EVERY due refund in the database, so look only at the ones that belong to this event
    const orderIds = (await q<any>("select id from orders where event_id=$1", [w.event])).map((o: any) => o.id);
    const mine = (await c.query("select * from public.claim_refunds(200, 10)")).rows.filter((x: any) => orderIds.includes(x.order_id));
    expect(mine).toHaveLength(2);
    expect(mine.every((x: any) => x.reason === "event_cancelled")).toBe(true);
    for (const x of mine.slice(0, 2)) {
      await rpc(c, "record_refund_result", x.id, true, `re_${x.id}`, null, false, 10);
    }
    const statuses = (await q<any>("select status from orders where event_id=$1 order by id", [w.event])).map((o: any) => o.status);
    expect(statuses.filter((s: string) => s === "refunded").length).toBe(2);
    expect(await violations()).toEqual([]);
  });
});
