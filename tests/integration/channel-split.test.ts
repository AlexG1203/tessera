import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "pg";
import { closePool, q } from "../helpers/db";
import { Fixtures, payEvent, rpc, startOrder, idemKey } from "../helpers/commerce";

/** Should-have S4: the channel split adds up to the event's real sales, counts only paid orders, and only members can read it. */
const fx = new Fixtures();
const clients: Client[] = [];
async function conn() { const c = new Client({ connectionString: process.env.SUPABASE_DB_URL }); await c.connect(); clients.push(c); return c; }
beforeAll(async () => { await q("insert into app_settings values ('environment','local') on conflict (key) do update set value=excluded.value"); });
afterAll(async () => { await Promise.all(clients.map((c) => c.end().catch(() => undefined))); await fx.cleanup(); await closePool(); });

async function buy(c: Client, w: Awaited<ReturnType<Fixtures["world"]>>, i: number, source: string | null, pay: boolean) {
  const hold = await rpc<any>(c, "reserve_inventory", w.users[i], w.tier, 1, 600);
  const order = await rpc<any>(c, "create_order", w.users[i], idemKey(), hold.hold_id, "mock", null, source);
  if (pay) await payEvent(c, "payment_succeeded", { id: order.payment.id, amount: order.order.total_cents });
  return order.order.total_cents as number;
}

describe("studio_channel_split", () => {
  it("groups paid orders by source ('direct' when none), sums to the event's revenue, and ignores unpaid orders", async () => {
    const w = await fx.world({ price: 2800, users: 6, total: 50 });
    const owner = (await q<{ id: string }>("select id from auth.users where id = $1", [w.users[5]]))[0]!.id;
    await q("insert into organization_members (organization_id, user_id, role) values ($1,$2,'viewer')", [w.org, owner]);
    const c = await conn();
    const t1 = await buy(c, w, 0, "newsletter", true);
    const t2 = await buy(c, w, 1, "newsletter", true);
    const t3 = await buy(c, w, 2, null, true);
    await buy(c, w, 3, "partner", false);            // pending: not counted
    const rows = await rpc<any[]>(c, "studio_channel_split", owner, w.event);
    expect(rows).toEqual([
      { source: "newsletter", orders: 2, revenue_cents: t1 + t2 },
      { source: "direct", orders: 1, revenue_cents: t3 },
    ]);
    const total = Number((await q<{ s: number }>("select coalesce(sum(total_cents),0) s from orders where event_id=$1 and status='paid'", [w.event]))[0]!.s);
    expect(rows.reduce((n, r) => n + r.revenue_cents, 0)).toBe(total);
  });

  it("is empty for an event without paid orders, and hidden from anyone outside the organization", async () => {
    const w = await fx.world({ price: 2800, users: 2 });
    const member = w.users[0]!, outsider = w.users[1]!;
    await q("insert into organization_members (organization_id, user_id, role) values ($1,$2,'owner')", [w.org, member]);
    const c = await conn();
    expect(await rpc<any[]>(c, "studio_channel_split", member, w.event)).toEqual([]);
    const err = await rpc(c, "studio_channel_split", outsider, w.event).then(() => "no error", (e: any) => e.message);
    expect(err).toBe("not_found");
    const err2 = await rpc(c, "studio_channel_split", member, "00000000-0000-0000-0000-000000000000").then(() => "no error", (e: any) => e.message);
    expect(err2).toBe("not_found");
  });
});
