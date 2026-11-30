import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "pg";
import { closePool, q } from "../helpers/db";
import { Fixtures, payEvent, rpc, idemKey } from "../helpers/commerce";

/** Should-have S6: the funnel and revenue numbers must equal a hand count of what the test itself did. */
const fx = new Fixtures();
const clients: Client[] = [];
async function conn() { const c = new Client({ connectionString: process.env.SUPABASE_DB_URL }); await c.connect(); clients.push(c); return c; }
beforeAll(async () => { await q("insert into app_settings values ('environment','local') on conflict (key) do update set value=excluded.value"); });
afterAll(async () => { await Promise.all(clients.map((c) => c.end().catch(() => undefined))); await fx.cleanup(); await closePool(); });

describe("studio_analytics", () => {
  it("funnel = holds, orders, paid; revenue per ticket type and channels match a hand count", async () => {
    const w = await fx.world({ price: 2000, users: 7, total: 100 });
    const member = w.users[6]!;
    await q("insert into organization_members (organization_id, user_id, role) values ($1,$2,'viewer')", [w.org, member]);
    const c = await conn();
    const fee = Number((await q<{ f: number }>("select fee_cents(2000) f"))[0]!.f);

    // 5 holds: 4 become orders (A,B paid with 2 tickets and 1 ticket; C pending; D pending), 1 is only a hold
    const mk = async (i: number, qty: number, source: string | null, pay: boolean, order: boolean) => {
      const hold = await rpc<any>(c, "reserve_inventory", w.users[i], w.tier, qty, 600);
      if (!order) return 0;
      const o = await rpc<any>(c, "create_order", w.users[i], idemKey(), hold.hold_id, "mock", null, source);
      if (pay) await payEvent(c, "payment_succeeded", { id: o.payment.id, amount: o.order.total_cents });
      return o.order.total_cents as number;
    };
    const a = await mk(0, 2, "newsletter", true, true);
    const b = await mk(1, 1, null, true, true);
    await mk(2, 1, null, false, true);
    await mk(3, 1, "partner", false, true);
    await mk(4, 1, null, false, false);

    const r = await rpc<any>(c, "studio_analytics", member, w.org, null);
    expect(r.funnel).toEqual({ holds: 5, orders: 4, paid: 2 });
    expect(r.tiers).toEqual([{ event: "Fixture event", tier: "General", tickets: 3, revenue_cents: 3 * (2000 + fee) }]);
    expect(a + b).toBe(3 * (2000 + fee));
    expect(r.channels).toEqual([{ source: "newsletter", orders: 1, revenue_cents: a }, { source: "direct", orders: 1, revenue_cents: b }]);

    // the same numbers when narrowed to the one event
    expect(await rpc<any>(c, "studio_analytics", member, w.org, w.event)).toEqual(r);
  });

  it("an organization with no activity is all zeros and empty lists", async () => {
    const w = await fx.world({ users: 1 });
    await q("insert into organization_members (organization_id, user_id, role) values ($1,$2,'owner')", [w.org, w.users[0]]);
    expect(await rpc<any>(await conn(), "studio_analytics", w.users[0], w.org, null)).toEqual({ funnel: { holds: 0, orders: 0, paid: 0 }, tiers: [], channels: [] });
  });

  it("is invisible to outsiders and refuses an event of another organization", async () => {
    const a = await fx.world({ users: 2 }), b = await fx.world({ users: 1 });
    await q("insert into organization_members (organization_id, user_id, role) values ($1,$2,'owner')", [a.org, a.users[0]]);
    const c = await conn();
    const fail = (...args: unknown[]) => rpc(c, "studio_analytics", ...args).then(() => "no error", (e: any) => e.message);
    expect(await fail(a.users[1], a.org, null)).toBe("not_found");       // not a member
    expect(await fail(a.users[0], b.org, null)).toBe("not_found");       // someone else's organization
    expect(await fail(a.users[0], a.org, b.event)).toBe("not_found");    // an event from another organization
  });

  it("does not count Crew Plan holds or seat orders in the funnel (a plan is one shared hold, not one checkout), but does count their revenue", async () => {
    const w = await fx.world({ price: 2000, users: 3, total: 100 });
    await q("insert into organization_members (organization_id, user_id, role) values ($1,$2,'owner')", [w.org, w.users[2]]);
    const c = await conn();
    const p = await rpc<any>(c, "create_crew_plan", w.users[0], w.event, w.tier, 2, "Test crew", idemKey(), 600);
    expect(p.plan_id, "the plan must really exist, or this test proves nothing").toBeTruthy();
    const seat = await rpc<any>(c, "claim_seat", w.users[1], p.plan_id, p.seats[1].id);
    expect(seat).toBeTruthy();
    const o = await rpc<any>(c, "create_seat_order", w.users[1], idemKey(), p.plan_id, p.seats[1].id, "mock", null);
    await payEvent(c, "payment_succeeded", { id: o.payment.id, amount: o.order.total_cents });
    expect(Number((await q<{ n: number }>("select count(*) n from inventory_holds where crew_plan_id = $1", [p.plan_id]))[0]!.n)).toBe(1);
    expect(Number((await q<{ n: number }>("select count(*) n from orders where crew_seat_id is not null and event_id = $1", [w.event]))[0]!.n)).toBe(1);

    const r = await rpc<any>(c, "studio_analytics", w.users[2], w.org, null);
    expect(r.funnel).toEqual({ holds: 0, orders: 0, paid: 0 });
    // the money is still real: the seat's ticket shows in revenue
    expect(r.tiers).toEqual([{ event: "Fixture event", tier: "General", tickets: 1, revenue_cents: o.order.total_cents }]);
  });
});
