import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "pg";
import { closePool, q } from "../helpers/db";
import { runConcurrently } from "../helpers/concurrency";
import { Fixtures, idemKey, payEvent, rpc, type World } from "../helpers/commerce";
import { makeUser } from "../helpers/db";

/**
 * Crew Plans: CP-01 to CP-15 (plan 32.6). One shared hold, one item of quantity 1 per seat, one order and payment per seat.
 * Every test drives the REAL database functions; races use separate connections. The clock is a per-connection setting, so
 * "time passes" is `app.now_override` on the connection that calls the function.
 */
const fx = new Fixtures();
const clients: Client[] = [];
async function conn() {
  const c = new Client({ connectionString: process.env.SUPABASE_DB_URL });
  await c.connect();
  clients.push(c);
  return c;
}
const TTL = 900;
const later = (seconds: number) => new Date(Date.now() + seconds * 1000).toISOString();
const at = (c: Client, iso: string) => c.query("select set_config('app.now_override', $1, false)", [iso]);

beforeAll(async () => { await q("insert into app_settings values ('environment','local') on conflict (key) do update set value=excluded.value"); });
afterAll(async () => { await Promise.all(clients.map((c) => c.end().catch(() => undefined))); await fx.cleanup(); await closePool(); });

const avail = async (w: World) => (await q<{ a: number }>("select (quantity_total - quantity_sold - tier_held(id))::int a from ticket_types where id = $1", [w.tier]))[0]!.a;
const plan = async (id: string) => (await q<any>("select * from crew_plans where id = $1", [id]))[0];
const seats = async (planId: string) => q<any>("select * from crew_seats where plan_id = $1 order by seat_no", [planId]);
const statuses = async (planId: string) => (await seats(planId)).map((s: any) => s.status);
const tickets = async (userIds: string[], w: World) => q<any>("select t.* from tickets t where t.owner_id = any($1) and t.ticket_type_id = $2", [userIds, w.tier]);

async function create(c: Client, w: World, host = 0, n = 3, key = idemKey()) {
  return rpc<any>(c, "create_crew_plan", w.users[host]!, w.event, w.tier, n, "Maya's crew", key, TTL);
}
async function claim(c: Client, w: World, who: number, planId: string, seat: string) {
  return rpc<any>(c, "claim_seat", w.users[who]!, planId, seat);
}
/** One seat's order, its payment, and the success event; returns the order id. */
async function paySeat(c: Client, w: World, who: number, planId: string, seatId: string, outcome: "success" | "fail" | "begin" = "success") {
  const o = await rpc<any>(c, "create_seat_order", w.users[who]!, idemKey(), planId, seatId, "mock", null);
  if (outcome !== "begin" || true) await rpc(c, "begin_payment", w.users[who]!, o.order.id, o.payment.id, 600);
  if (outcome === "success") await payEvent(c, "payment_succeeded", { id: o.payment.id, amount: o.order.total_cents });
  if (outcome === "fail") await payEvent(c, "payment_failed", { id: o.payment.id }, { failure: "card_declined" });
  return o;
}

/** Someone else really buys every ticket that is still available (reserve, order, payment event), instead of editing counters. */
async function buyOut(c: Client, w: World, buyerIdx: number) {
  // count on THIS connection: its clock may have been moved forward, and held seats are judged by that clock
  const left = (await c.query("select (quantity_total - quantity_sold - tier_held(id))::int a from ticket_types where id = $1", [w.tier])).rows[0].a as number;
  if (left <= 0) return;
  const hold = await rpc<any>(c, "reserve_inventory", w.users[buyerIdx], w.tier, left, 600);
  const o = await rpc<any>(c, "create_order", w.users[buyerIdx], idemKey(), hold.hold_id, "mock", null, null);
  await payEvent(c, "payment_succeeded", { id: o.payment.id, amount: o.order.total_cents });
}

describe("CP-01 to CP-04: creating a plan", () => {
  it("CP-01 a host creates a plan of 3: availability drops by 3, the host holds seat 1, the plan and hold expire together", async () => {
    const w = await fx.world({ total: 10, users: 3 });
    const c = await conn();
    const r = await create(c, w, 0, 3);
    expect(await avail(w)).toBe(7);
    expect(r.available_after).toBe(7);
    expect(r.seats.map((s: any) => s.status)).toEqual(["claimed", "invited", "invited"]);
    const items = await q<any>("select quantity, status from inventory_hold_items where hold_id = $1", [r.hold_id]);
    expect(items).toHaveLength(3);
    expect(items.every((i) => i.quantity === 1 && i.status === "active")).toBe(true);
    const p = await plan(r.plan_id), h = (await q<any>("select expires_at from inventory_holds where id = $1", [r.hold_id]))[0];
    expect(p).toMatchObject({ status: "open", host_id: w.users[0], name: "Maya's crew" });
    expect(new Date(p.expires_at).getTime()).toBe(new Date(h.expires_at).getTime());
  });

  it("CP-02 not enough tickets is refused with how many are left, and NOTHING is written", async () => {
    const w = await fx.world({ total: 2, users: 1 });
    const c = await conn();
    const e = await c.query("select public.create_crew_plan($1,$2,$3,3,'x',$4,$5)", [w.users[0], w.event, w.tier, idemKey(), TTL]).then(() => null, (x) => x);
    expect(e).toMatchObject({ message: "sold_out", code: "TS409", detail: "2" });
    expect((await q<any>("select count(*)::int n from crew_plans where event_id = $1", [w.event]))[0].n).toBe(0);
    expect((await q<any>("select count(*)::int n from inventory_holds where event_id = $1", [w.event]))[0].n).toBe(0);
    expect(await avail(w)).toBe(2);
  });

  it("CP-03 two hosts racing for the last 3 seats: exactly one plan exists", async () => {
    const w = await fx.world({ total: 3, users: 2 });
    const res = await runConcurrently(2, (c, i) => c.query("select public.create_crew_plan($1,$2,$3,3,'race',$4,$5)", [w.users[i], w.event, w.tier, idemKey(), TTL]));
    expect(res.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await avail(w)).toBe(0);
    expect((await q<any>("select count(*)::int n from crew_plans where event_id = $1", [w.event]))[0].n).toBe(1);
  });

  it("CP-04 the same key twice is one plan (a double click); a second open plan by the same host is plan_exists with its id", async () => {
    const w = await fx.world({ total: 10, users: 1 });
    const c = await conn();
    const key = idemKey();
    const a = await create(c, w, 0, 2, key), b = await create(c, w, 0, 2, key);
    expect(b.plan_id).toBe(a.plan_id);
    expect(b.replayed).toBe(true);
    expect(await avail(w)).toBe(8); // held once, not twice
    const e = await c.query("select public.create_crew_plan($1,$2,$3,2,'again',$4,$5)", [w.users[0], w.event, w.tier, idemKey(), TTL]).then(() => null, (x) => x);
    expect(e).toMatchObject({ message: "plan_exists", code: "TS409", detail: a.plan_id });
  });

  it("the seat count is bounded 2 to 6 and by the per-order limit", async () => {
    const w = await fx.world({ total: 20, users: 1, perOrderMax: 4 });
    const c = await conn();
    for (const n of [0, 1, 7, 5]) {
      const e = await c.query("select public.create_crew_plan($1,$2,$3,$4,'x',$5,$6)", [w.users[0], w.event, w.tier, n, idemKey(), TTL]).then(() => null, (x) => x);
      expect(e?.message, `${n} seats`).toBe("bad_seat_count");
    }
    expect((await create(c, w, 0, 4)).seats).toHaveLength(4);
  });
});

describe("CP-05: claiming a seat", () => {
  it("two people racing for ONE seat: exactly one wins, the other gets seat_taken", async () => {
    const w = await fx.world({ total: 10, users: 3 });
    const c0 = await conn();
    const p = await create(c0, w, 0, 2);
    const open = p.seats[1].id;
    const res = await runConcurrently(2, (c, i) => c.query("select public.claim_seat($1,$2,$3)", [w.users[i + 1], p.plan_id, open]));
    expect(res.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const lost = res.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect((lost.reason as { message: string }).message).toBe("seat_taken");
    expect((await statuses(p.plan_id))).toEqual(["claimed", "claimed"]);
  });

  it("one person cannot hold two seats; claiming your own seat again is harmless", async () => {
    const w = await fx.world({ total: 10, users: 2 });
    const c = await conn();
    const p = await create(c, w, 0, 3);
    await claim(c, w, 1, p.plan_id, p.seats[1].id);
    const e = await c.query("select public.claim_seat($1,$2,$3)", [w.users[1], p.plan_id, p.seats[2].id]).then(() => null, (x) => x);
    expect(e?.message).toBe("already_in_plan");
    const again = await claim(c, w, 1, p.plan_id, p.seats[1].id);
    expect(again.already).toBe(true);
    // the host also cannot take a second seat
    const h = await c.query("select public.claim_seat($1,$2,$3)", [w.users[0], p.plan_id, p.seats[2].id]).then(() => null, (x) => x);
    expect(h?.message).toBe("already_in_plan");
  });

  it("six people claiming five open seats at once: five win, one is told the plan is full, and nobody holds two", async () => {
    const w = await fx.world({ total: 10, users: 7 });
    const c0 = await conn();
    const p = await create(c0, w, 0, 6);
    const res = await runConcurrently(6, async (c, i) => {
      for (const s of p.seats.slice(1)) {
        try { await c.query("select public.claim_seat($1,$2,$3)", [w.users[i + 1], p.plan_id, s.id]); return "won"; }
        catch (e) { if ((e as { message: string }).message !== "seat_taken") throw e; }
      }
      return "full";
    });
    const outcomes = res.map((r) => (r.status === "fulfilled" ? r.value : "error"));
    expect(outcomes.filter((x) => x === "won")).toHaveLength(5);
    expect(outcomes.filter((x) => x === "full")).toHaveLength(1);
    const users = (await seats(p.plan_id)).map((s: any) => s.user_id);
    expect(new Set(users).size).toBe(6);
  });
});

describe("CP-06 and CP-07: expiry", () => {
  it("CP-06 host + member paid, the third seat never claimed: that seat is released, the plan is partially_completed, the tickets stay", async () => {
    const w = await fx.world({ total: 10, users: 3 });
    const c = await conn();
    const p = await create(c, w, 0, 3);
    await claim(c, w, 1, p.plan_id, p.seats[1].id);
    await paySeat(c, w, 0, p.plan_id, p.seats[0].id);
    await paySeat(c, w, 1, p.plan_id, p.seats[1].id);
    expect(await avail(w)).toBe(7 + 0); // 10 - 2 sold - 1 still held
    await at(c, later(TTL + 5));
    await rpc(c, "expire_holds");
    expect(await statuses(p.plan_id)).toEqual(["paid", "paid", "released"]);
    expect((await plan(p.plan_id)).status).toBe("partially_completed");
    expect(await tickets([w.users[0]!, w.users[1]!], w)).toHaveLength(2);
    expect(await avail(w)).toBe(8); // the released seat is back on sale
  });

  it("CP-07 nobody paid: the plan expires and every seat goes back on sale", async () => {
    const w = await fx.world({ total: 10, users: 2 });
    const c = await conn();
    const p = await create(c, w, 0, 4);
    await claim(c, w, 1, p.plan_id, p.seats[1].id);
    expect(await avail(w)).toBe(6);
    await at(c, later(TTL + 5));
    await rpc(c, "expire_holds");
    expect((await plan(p.plan_id)).status).toBe("expired");
    expect(await statuses(p.plan_id)).toEqual(["released", "released", "released", "released"]);
    expect(await avail(w)).toBe(10);
    expect(await tickets(w.users, w)).toHaveLength(0);
  });

  it("CP-14 the sweep never runs: reading the plan after the deadline still flips it and frees the seats (lazy expiry)", async () => {
    const w = await fx.world({ total: 10, users: 1 });
    const c = await conn();
    const p = await create(c, w, 0, 3);
    await at(c, later(TTL + 5));
    const view = await rpc<any>(c, "get_plan_view", p.plan_id, w.users[0]);
    expect(view.plan.status).toBe("expired");
    expect(view.seats.map((s: any) => s.status)).toEqual(["released", "released", "released"]);
    expect(await avail(w)).toBe(10);
  });
});

describe("CP-08 to CP-10: payments inside a plan", () => {
  it("CP-08 a payment in flight when the hold expires is NOT cut off: the seat stays paying, the plan stays open, then success pays it", async () => {
    const w = await fx.world({ total: 10, users: 2 });
    const c = await conn();
    const p = await create(c, w, 0, 2);
    await claim(c, w, 1, p.plan_id, p.seats[1].id);
    // A real buyer presses Pay NEAR the end of the hold: 30 seconds before the deadline. begin_payment then protects the seat for
    // 10 minutes from THAT moment, so the protection outlives the deadline.
    await at(c, later(TTL - 30));
    const o = await paySeat(c, w, 1, p.plan_id, p.seats[1].id, "begin"); // begin_payment called, no result yet
    expect((await seats(p.plan_id))[1].status).toBe("paying");
    await at(c, later(TTL + 5)); // the deadline passes; the protection (until about deadline + 570 s) has not
    await rpc(c, "expire_holds");
    expect((await seats(p.plan_id)).map((s: any) => s.status)).toEqual(["released", "paying"]);
    expect((await plan(p.plan_id)).status).toBe("open"); // still waiting for the payment
    await payEvent(c, "payment_succeeded", { id: o.payment.id, amount: o.order.total_cents });
    expect((await seats(p.plan_id))[1].status).toBe("paid");
    expect((await plan(p.plan_id)).status).toBe("partially_completed"); // one paid, and the host's own seat was released unpaid (as in CP-06)
    expect(await tickets([w.users[1]!], w)).toHaveLength(1);
  });

  it("CP-09 a failed payment hits ONLY that seat: it can try again on the same order, the others never change", async () => {
    const w = await fx.world({ total: 10, users: 3 });
    const c = await conn();
    const p = await create(c, w, 0, 3);
    await claim(c, w, 1, p.plan_id, p.seats[1].id);
    await claim(c, w, 2, p.plan_id, p.seats[2].id);
    await paySeat(c, w, 0, p.plan_id, p.seats[0].id);
    const o = await paySeat(c, w, 1, p.plan_id, p.seats[1].id, "fail");
    expect(await statuses(p.plan_id)).toEqual(["paid", "payment_failed", "claimed"]);
    expect((await q<any>("select status from orders where id = $1", [o.order.id]))[0].status).toBe("pending"); // the ORDER is not failed
    const again = await rpc<any>(c, "create_seat_order", w.users[1], idemKey(), p.plan_id, p.seats[1].id, "mock", null);
    expect(again.order.id).toBe(o.order.id); // a new attempt on the same order
    expect(again.payment.attempt_no).toBe(2);
    expect((await seats(p.plan_id))[1].status).toBe("paying");
    await rpc(c, "begin_payment", w.users[1], again.order.id, again.payment.id, 600);
    await payEvent(c, "payment_succeeded", { id: again.payment.id, amount: again.order.total_cents });
    expect(await statuses(p.plan_id)).toEqual(["paid", "paid", "claimed"]);
  });

  it("CP-10 after protection lapses, a late success re-reserves the seat if stock exists, and refunds if it does not", async () => {
    const w = await fx.world({ total: 4, users: 3 });
    const c = await conn();
    const p = await create(c, w, 0, 2);
    await claim(c, w, 1, p.plan_id, p.seats[1].id);
    const o = await paySeat(c, w, 1, p.plan_id, p.seats[1].id, "begin");
    await at(c, later(TTL + 700)); // past the deadline AND the 600 s protection
    await rpc(c, "expire_holds");
    expect((await seats(p.plan_id))[1].status).toBe("released");
    // stock exists (4 total, nobody else took them): late success is honoured
    await payEvent(c, "payment_succeeded", { id: o.payment.id, amount: o.order.total_cents });
    expect((await seats(p.plan_id))[1].status).toBe("paid"); // released by EXPIRY may be revived by a late success
    expect((await q<any>("select status, note from orders where id = $1", [o.order.id]))[0]).toMatchObject({ status: "paid", note: "late_confirmed" });

    // and with no stock left, the money goes back
    const w2 = await fx.world({ total: 2, users: 3 });
    const c2 = await conn(); // a FRESH connection: `c` has its clock moved forward from the first half, which would make this plan born expired
    const p2 = await create(c2, w2, 0, 2);
    await claim(c2, w2, 1, p2.plan_id, p2.seats[1].id);
    const o2 = await paySeat(c2, w2, 1, p2.plan_id, p2.seats[1].id, "begin");
    await at(c2, later(TTL + 700));
    await rpc(c2, "expire_holds");
    await buyOut(c2, w2, 2); // someone else really buys everything that is left
    await payEvent(c2, "payment_succeeded", { id: o2.payment.id, amount: o2.order.total_cents });
    expect((await seats(p2.plan_id))[1].status).toBe("released");
    expect((await q<any>("select status from orders where id = $1", [o2.order.id]))[0].status).toBe("refund_required");
    expect((await q<any>("select reason, status from refunds where order_id = $1", [o2.order.id]))[0]).toMatchObject({ reason: "late_payment_no_stock", status: "queued" });
    expect(await tickets([w2.users[1]!], w2)).toHaveLength(0);
  });
});

describe("CP-11 to CP-13: cancel, extend, removed seats", () => {
  it("CP-11 the host cancels: unpaid seats go back on sale, paid seats keep their tickets, an in-flight seat may still pay, no refunds", async () => {
    const w = await fx.world({ total: 10, users: 4 });
    const c = await conn();
    const p = await create(c, w, 0, 4);
    for (const i of [1, 2]) await claim(c, w, i, p.plan_id, p.seats[i]!.id);
    await paySeat(c, w, 0, p.plan_id, p.seats[0].id);
    const inflight = await paySeat(c, w, 1, p.plan_id, p.seats[1].id, "begin");
    const r = await rpc<any>(c, "cancel_crew_plan", w.users[0], p.plan_id);
    expect(r).toMatchObject({ status: "cancelled", kept_paid_seats: 1 });
    expect(await statuses(p.plan_id)).toEqual(["paid", "paying", "released", "released"]);
    expect((await plan(p.plan_id)).status).toBe("cancelled");
    expect(await avail(w)).toBe(10 - 1 - 1); // 1 sold, 1 still protected
    await payEvent(c, "payment_succeeded", { id: inflight.payment.id, amount: inflight.order.total_cents });
    expect((await seats(p.plan_id))[1].status).toBe("paid"); // it may still pay and keeps its ticket
    expect((await q<any>("select count(*)::int n from refunds where order_id in (select order_id from crew_seats where plan_id = $1)", [p.plan_id]))[0].n).toBe(0);
    expect((await rpc<any>(c, "cancel_crew_plan", w.users[0], p.plan_id)).status).toBe("cancelled"); // idempotent
  });

  it("CP-12 the host extends ONCE by the requested time; plan and hold stay equal; after expiry it is refused", async () => {
    const w = await fx.world({ total: 10, users: 2 });
    const c = await conn();
    const p = await create(c, w, 0, 2);
    const before = new Date((await plan(p.plan_id)).expires_at).getTime();
    const r = await rpc<any>(c, "extend_crew_plan", w.users[0], p.plan_id, 600);
    expect(new Date(r.expires_at).getTime()).toBe(before + 600_000);
    const h = (await q<any>("select expires_at from inventory_holds where id = $1", [p.hold_id]))[0];
    expect(new Date(h.expires_at).getTime()).toBe(before + 600_000);
    expect((await q<any>("select * from invariant_violations()")).filter((v) => v.rule === "I-14")).toEqual([]);
    const e = await c.query("select public.extend_crew_plan($1,$2,600)", [w.users[0], p.plan_id]).then(() => null, (x) => x);
    expect(e?.message).toBe("plan_already_extended");
    const w2 = await fx.world({ total: 10, users: 1 });
    const p2 = await create(c, w2, 0, 2);
    await at(c, later(TTL + 5));
    await rpc(c, "expire_holds");
    const e2 = await c.query("select public.extend_crew_plan($1,$2,600)", [w2.users[0], p2.plan_id]).then(() => null, (x) => x);
    expect(e2?.message).toBe("plan_not_open");
  });

  it("only the host can extend or cancel; a member or stranger gets a 404", async () => {
    const w = await fx.world({ total: 10, users: 3 });
    const c = await conn();
    const p = await create(c, w, 0, 2);
    await claim(c, w, 1, p.plan_id, p.seats[1].id);
    for (const who of [1, 2]) {
      for (const fn of ["extend_crew_plan", "cancel_crew_plan"]) {
        const e = await c.query(fn === "extend_crew_plan" ? "select public.extend_crew_plan($1,$2,600)" : "select public.cancel_crew_plan($1,$2)", [w.users[who], p.plan_id]).then(() => null, (x) => x);
        expect(e, `${fn} by user ${who}`).toMatchObject({ message: "not_found", code: "TS404" });
      }
    }
  });

  it("CP-13 a member leaves, the host removes another: both seats return to sale and are NEVER re-offered; a paid seat cannot be removed", async () => {
    const w = await fx.world({ total: 10, users: 4 });
    const c = await conn();
    const p = await create(c, w, 0, 4);
    for (const i of [1, 2, 3]) await claim(c, w, i, p.plan_id, p.seats[i]!.id);
    await paySeat(c, w, 3, p.plan_id, p.seats[3].id);
    expect(await avail(w)).toBe(6);
    await rpc(c, "leave_seat", w.users[1], p.plan_id, p.seats[1].id);
    await rpc(c, "remove_seat", w.users[0], p.plan_id, p.seats[2].id);
    expect(await statuses(p.plan_id)).toEqual(["claimed", "declined", "removed", "paid"]);
    expect(await avail(w)).toBe(8);
    const e = await c.query("select public.claim_seat($1,$2,$3)", [w.users[1], p.plan_id, p.seats[1].id]).then(() => null, (x) => x);
    expect(e?.message).toBe("seat_taken"); // never re-offered
    const paid = await c.query("select public.remove_seat($1,$2,$3)", [w.users[0], p.plan_id, p.seats[3].id]).then(() => null, (x) => x);
    expect(paid?.message).toBe("seat_not_removable");
    const host = await c.query("select public.remove_seat($1,$2,$3)", [w.users[0], p.plan_id, p.seats[0].id]).then(() => null, (x) => x);
    expect(host?.message).toBe("host_cannot_leave");
  });

  it("a late success for a seat the HOST CANCELLED is never revived: the seat stays released, and with no stock the money goes back", async () => {
    // reachable route: the member presses Pay, protection lapses, the host cancels the plan (reason plan_cancelled, NOT expired),
    // someone else buys the last tickets, and then the old payment finally succeeds
    const w = await fx.world({ total: 2, users: 2 });
    const c = await conn();
    const p = await create(c, w, 0, 2);
    await claim(c, w, 1, p.plan_id, p.seats[1].id);
    const o = await paySeat(c, w, 1, p.plan_id, p.seats[1].id, "fail"); // seat is payment_failed, item still active
    await rpc(c, "cancel_crew_plan", w.users[0], p.plan_id);
    expect((await seats(p.plan_id))[1].status).toBe("released");
    await buyOut(c, w, 0); // the host's own seat is gone too after cancel, so the whole tier is for sale: someone buys it all
    await payEvent(c, "payment_succeeded", { id: o.payment.id, amount: o.order.total_cents });
    expect((await seats(p.plan_id))[1].status).toBe("released"); // released by CANCEL, not by expiry: not revived
    expect((await q<any>("select status from orders where id = $1", [o.order.id]))[0].status).toBe("refund_required");
    expect((await q<any>("select reason from refunds where order_id = $1", [o.order.id]))[0].reason).toBe("late_payment_no_stock");
    expect(await tickets([w.users[1]!], w)).toHaveLength(0);
  });
});

describe("seat orders", () => {
  it("only the seat's owner can pay for it; money comes from the tier, the same key replays, another key is seat_busy", async () => {
    const w = await fx.world({ total: 10, users: 3, price: 2800 });
    const c = await conn();
    const p = await create(c, w, 0, 3);
    await claim(c, w, 1, p.plan_id, p.seats[1].id);
    const stranger = await c.query("select public.create_seat_order($1,$2,$3,$4,'mock',null)", [w.users[2], idemKey(), p.plan_id, p.seats[1].id]).then(() => null, (x) => x);
    expect(stranger).toMatchObject({ message: "not_found", code: "TS404" });
    const open = await c.query("select public.create_seat_order($1,$2,$3,$4,'mock',null)", [w.users[2], idemKey(), p.plan_id, p.seats[2].id]).then(() => null, (x) => x);
    expect(open?.message).toBe("not_found"); // an unclaimed seat has no owner to pay
    const key = idemKey();
    const a = await rpc<any>(c, "create_seat_order", w.users[1], key, p.plan_id, p.seats[1].id, "mock", null);
    expect(a.order.total_cents).toBe(2952);
    expect(a.replayed).toBe(false);
    const b = await rpc<any>(c, "create_seat_order", w.users[1], key, p.plan_id, p.seats[1].id, "mock", null);
    expect(b.order.id).toBe(a.order.id);
    expect(b.replayed).toBe(true);
    const busy = await c.query("select public.create_seat_order($1,$2,$3,$4,'mock',null)", [w.users[1], idemKey(), p.plan_id, p.seats[1].id]).then(() => null, (x) => x);
    expect(busy?.message).toBe("seat_busy");
  });
});

describe("get_plan_view exposes public fields only", () => {
  it("no user ids, emails or other people's order ids; the viewer's own seat carries can_pay and their order", async () => {
    const w = await fx.world({ total: 10, users: 3 });
    const c = await conn();
    const p = await create(c, w, 0, 3);
    await claim(c, w, 1, p.plan_id, p.seats[1].id);
    await paySeat(c, w, 0, p.plan_id, p.seats[0].id);
    const anon = await rpc<any>(c, "get_plan_view", p.plan_id, null);
    const text = JSON.stringify(anon);
    for (const id of w.users) expect(text).not.toContain(id);
    expect(text).not.toMatch(/@|order_id|user_id/);
    expect(anon.my_seat).toBeNull();
    expect(anon.seats.every((s: any) => s.is_mine === false)).toBe(true);
    const luca = await rpc<any>(c, "get_plan_view", p.plan_id, w.users[1]);
    expect(luca.my_seat).toMatchObject({ status: "claimed", can_pay: true });
    expect(luca.seats.filter((s: any) => s.is_mine)).toHaveLength(1);
    expect(luca.plan).toMatchObject({ is_host: false, can_extend: false, can_cancel: false });
    const host = await rpc<any>(c, "get_plan_view", p.plan_id, w.users[0]);
    expect(host.plan).toMatchObject({ is_host: true, can_extend: true, can_cancel: true });
    expect(host.my_seat.order_id).not.toBeNull();
    expect(host.tier.all_in_cents).toBe(2952);
    await expect(c.query("select public.get_plan_view('00000000-0000-0000-0000-000000000000', null)")).rejects.toMatchObject({ message: "not_found" });
  });

  it("neither API role can call any Crew function directly", async () => {
    const c = await conn();
    for (const role of ["anon", "authenticated"]) {
      await c.query(`set role ${role}`);
      for (const fn of ["create_crew_plan('00000000-0000-0000-0000-000000000000','00000000-0000-0000-0000-000000000000','00000000-0000-0000-0000-000000000000',2,'x','12345678',60)",
        "claim_seat('00000000-0000-0000-0000-000000000000','00000000-0000-0000-0000-000000000000','00000000-0000-0000-0000-000000000000')",
        "get_plan_view('00000000-0000-0000-0000-000000000000', null)", "_refresh_plan_status('00000000-0000-0000-0000-000000000000')"]) {
        const e = await c.query(`select public.${fn}`).then(() => null, (x) => x);
        expect(e?.code, `${role} ${fn.slice(0, 20)}`).toBe("42501");
      }
      await c.query("reset role");
    }
  });
});

describe("CP-15: lock-order stress", () => {
  it("20 workers mixing create, claim, pay, expire and cancel on a 6-seat tier: no deadlock, nothing oversold, invariants hold", async () => {
    const w = await fx.world({ total: 6, users: 20 });
    const deadlocks: string[] = [];
    const res = await runConcurrently(20, async (c, i) => {
      const me = w.users[i]!;
      try {
        // everyone races to host a 2-seat plan; the ones that win then get claimed, paid, extended or cancelled by others
        const made = await c.query("select public.create_crew_plan($1,$2,$3,2,'stress',$4,$5) r", [me, w.event, w.tier, idemKey(), TTL]).then((r) => r.rows[0].r, () => null);
        if (made) {
          if (i % 3 === 0) await c.query("select public.cancel_crew_plan($1,$2)", [me, made.plan_id]);
          else if (i % 3 === 1) await c.query("select public.extend_crew_plan($1,$2,600)", [me, made.plan_id]);
        }
        // others try to join whatever is open, pay, and the sweep runs
        const open = await c.query("select p.id, s.id seat from crew_plans p join crew_seats s on s.plan_id = p.id where p.event_id = $1 and p.status = 'open' and s.status = 'invited' limit 3", [w.event]);
        for (const row of open.rows) {
          const got = await c.query("select public.claim_seat($1,$2,$3)", [me, row.id, row.seat]).then(() => true, () => false);
          if (got) {
            const o = await c.query("select public.create_seat_order($1,$2,$3,$4,'mock',null) r", [me, idemKey(), row.id, row.seat]).then((r) => r.rows[0].r, () => null);
            if (o) {
              await c.query("select public.begin_payment($1,$2,$3,600)", [me, o.order.id, o.payment.id]).catch(() => undefined);
              await c.query("select public.apply_payment_event('mock',$1,'payment_succeeded',null,$2,$3,null,'{}')", [`test-evt-${i}-${Math.random()}`, o.payment.id, o.order.total_cents]).catch(() => undefined);
            }
            break;
          }
        }
        if (i % 5 === 0) await c.query("select public.expire_holds()");
        return "ok";
      } catch (e) {
        const code = (e as { code?: string; message?: string }).code;
        if (code === "40P01") deadlocks.push((e as Error).message);
        return code ?? "error";
      }
    });
    expect(deadlocks).toEqual([]);
    expect(res.every((r) => r.status === "fulfilled")).toBe(true);
    const t = (await q<any>("select quantity_sold, tier_held(id)::int held, quantity_total from ticket_types where id = $1", [w.tier]))[0];
    expect(t.quantity_sold + t.held).toBeLessThanOrEqual(t.quantity_total); // never oversold
    const sold = (await q<any>("select count(*)::int n from tickets where ticket_type_id = $1 and status in ('valid','used','refunded')", [w.tier]))[0].n;
    expect(sold).toBe(t.quantity_sold);
    // the database's own list of broken rules must be empty for this world (plans, holds, sold counts, order arithmetic)
    const bad = await q<any>("select * from invariant_violations()");
    if (bad.length) console.log("VIOLATIONS", JSON.stringify(bad), JSON.stringify(await q("select s.status seat, i.status item, i.released_reason, o.status ord, p.status pay from crew_seats s join inventory_hold_items i on i.id=s.hold_item_id left join orders o on o.id=s.order_id left join payments p on p.order_id=o.id where s.ticket_type_id=$1 order by 1,2", [w.tier])));
    expect(bad).toEqual([]);
  });
});

void makeUser;
