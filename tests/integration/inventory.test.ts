import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closePool, pool, q } from "../helpers/db";
import { pgCode, pgMessage, runConcurrently } from "../helpers/concurrency";
import { makePublishedEvent, makeTier, makeUser } from "../helpers/fixtures";

/**
 * Concurrency tests commit REAL rows (they need separate connections), so every test builds its own
 * uniquely named fixtures and the whole file cleans up after itself.
 */
const created = { users: [] as string[], orgs: [] as string[] };

async function committed<T>(fn: (c: import("pg").PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query("begin");
    const r = await fn(c);
    await c.query("commit");
    return r;
  } catch (e) {
    await c.query("rollback");
    throw e;
  } finally {
    c.release();
  }
}

async function setup(total: number, opts: { perOrderMax?: number; users?: number } = {}) {
  return committed(async (c) => {
    const ev = await makePublishedEvent(c, { capacity: Math.max(total, 1000) });
    const tier = await makeTier(c, ev.event, { total, perOrderMax: opts.perOrderMax ?? 8 });
    await c.query("update events set max_tickets_per_order = 20 where id = $1", [ev.event]);
    const users: string[] = [];
    for (let i = 0; i < (opts.users ?? 1); i++) users.push((await makeUser(c)).id);
    created.users.push(...users);
    created.orgs.push(ev.org);
    return { ...ev, tier, users };
  });
}

const reserve = (c: import("pg").Client, user: string, tier: string, qty: number, ttl = 600) =>
  c.query("select public.reserve_inventory($1,$2,$3,$4) as r", [user, tier, qty, ttl]).then((r) => r.rows[0].r as Record<string, unknown>);

beforeAll(async () => {
  await q("insert into app_settings values ('environment','local') on conflict (key) do update set value=excluded.value");
});

afterAll(async () => {
  // Remove committed fixtures (children first). Safe: only rows created by this file's users/orgs.
  if (created.users.length) {
    await q("delete from inventory_hold_items where hold_id in (select id from inventory_holds where user_id = any($1))", [created.users]);
    await q("delete from inventory_holds where user_id = any($1)", [created.users]);
    await q("delete from ticket_types where event_id in (select id from events where organization_id = any($1))", [created.orgs]);
    await q("delete from events where organization_id = any($1)", [created.orgs]);
    await q("delete from venues where organization_id = any($1)", [created.orgs]);
    await q("delete from organizations where id = any($1)", [created.orgs]);
    await q("delete from auth.users where id = any($1)", [created.users]);
  }
  await closePool();
});

describe("T1 — concurrent holds never oversell", () => {
  it("50 users race for a 10-seat tier: exactly 10 succeed, 40 get sold_out, nothing is oversold", async () => {
    const s = await setup(10, { users: 50 });
    const results = await runConcurrently(50, (c, i) => reserve(c, s.users[i]!, s.tier, 1));
    const ok = results.filter((r) => r.status === "fulfilled");
    const failed = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    expect(ok.length).toBe(10);
    expect(failed.length).toBe(40);
    expect(new Set(failed.map(pgMessage))).toEqual(new Set(["sold_out"]));
    expect(new Set(failed.map(pgCode))).toEqual(new Set(["TS409"]));
    const [held] = await q<{ h: number }>("select tier_held($1) h", [s.tier]);
    expect(held!.h).toBe(10);
    const [sold] = await q<{ s: number }>("select quantity_sold s from ticket_types where id=$1", [s.tier]);
    expect(sold!.s).toBe(0); // holds never touch quantity_sold
  });

  it("25 users each ask for 2 of 10: exactly 5 succeed", async () => {
    const s = await setup(10, { users: 25 });
    const results = await runConcurrently(25, (c, i) => reserve(c, s.users[i]!, s.tier, 2));
    expect(results.filter((r) => r.status === "fulfilled").length).toBe(5);
    expect((await q<{ h: number }>("select tier_held($1) h", [s.tier]))[0]!.h).toBe(10);
  });

  it("mixed quantities 1..3 from 50 users: held never exceeds capacity and the tier ends fully reserved or one short", async () => {
    const s = await setup(10, { users: 50 });
    const qty = (i: number) => (i % 3) + 1;
    const results = await runConcurrently(50, (c, i) => reserve(c, s.users[i]!, s.tier, qty(i)));
    const held = (await q<{ h: number }>("select tier_held($1) h", [s.tier]))[0]!.h;
    expect(held).toBeLessThanOrEqual(10);
    const granted = results.reduce((n, r, i) => n + (r.status === "fulfilled" ? qty(i) : 0), 0);
    expect(granted).toBe(held); // every granted ticket is accounted for, none invented
    // With 50 requesters of 1-3 each, nothing smaller than 1 can fit once held >= 10.
    expect(held).toBe(10);
  });

  it("the same user racing against themselves ends with ONE active hold (previous hold is replaced)", async () => {
    const s = await setup(10, { users: 1 });
    const results = await runConcurrently(8, (c) => reserve(c, s.users[0]!, s.tier, 2));
    expect(results.filter((r) => r.status === "fulfilled").length).toBeGreaterThanOrEqual(1);
    const active = await q<{ n: number }>("select count(*)::int n from inventory_holds where user_id=$1 and status in ('active','partially_consumed')", [s.users[0]]);
    expect(active[0]!.n).toBe(1);
    expect((await q<{ h: number }>("select tier_held($1) h", [s.tier]))[0]!.h).toBe(2);
  });
});

describe("reserve_inventory — rules", () => {
  it("returns hold id, item id, expiry, quantity and availability after", async () => {
    const s = await setup(10);
    const r = await reserve(await newClient(), s.users[0]!, s.tier, 3, 600);
    expect(r).toMatchObject({ quantity: 3, ticket_type_id: s.tier, available_after: 7 });
    expect(typeof r.hold_id).toBe("string");
    expect(typeof r.item_id).toBe("string");
    const exp = new Date(r.expires_at as string).getTime();
    expect(exp - Date.now()).toBeGreaterThan(590_000);
    expect(exp - Date.now()).toBeLessThan(610_000);
  });

  it("rejects quantity < 1 and ttl < 30 seconds", async () => {
    const s = await setup(10);
    const c = await newClient();
    await expect(reserve(c, s.users[0]!, s.tier, 0)).rejects.toMatchObject({ message: "bad_quantity", code: "TS400" });
    await expect(reserve(c, s.users[0]!, s.tier, 1, 5)).rejects.toMatchObject({ message: "bad_ttl", code: "TS400" });
  });

  it("enforces the per-order limit (smaller of tier and event limits)", async () => {
    const s = await setup(50, { perOrderMax: 4 });
    const c = await newClient();
    await expect(reserve(c, s.users[0]!, s.tier, 5)).rejects.toMatchObject({ message: "per_order_limit", code: "TS409", detail: "4" });
    await reserve(c, s.users[0]!, s.tier, 4);
  });

  it("sold_out reports how many are actually left", async () => {
    const s = await setup(5, { users: 2 });
    const c = await newClient();
    await reserve(c, s.users[0]!, s.tier, 3);
    await expect(reserve(c, s.users[1]!, s.tier, 4)).rejects.toMatchObject({ message: "sold_out", detail: "2" });
  });

  it("counts already-sold tickets against availability", async () => {
    const s = await setup(10);
    await q("update ticket_types set quantity_sold = 8 where id=$1", [s.tier]);
    const c = await newClient();
    await expect(reserve(c, s.users[0]!, s.tier, 3)).rejects.toMatchObject({ message: "sold_out", detail: "2" });
    await reserve(c, s.users[0]!, s.tier, 2);
  });

  it("refuses an unpublished event, an inactive tier, and a tier outside its sale window", async () => {
    const s = await setup(10);
    const c = await newClient();
    await q("update ticket_types set is_active=false where id=$1", [s.tier]);
    await expect(reserve(c, s.users[0]!, s.tier, 1)).rejects.toMatchObject({ message: "tier_off_sale" });
    await q("update ticket_types set is_active=true, sale_start_at = now() + interval '1 day' where id=$1", [s.tier]);
    await expect(reserve(c, s.users[0]!, s.tier, 1)).rejects.toMatchObject({ message: "tier_off_sale" });
    await q("update ticket_types set sale_start_at = null, sale_end_at = now() - interval '1 minute' where id=$1", [s.tier]);
    await expect(reserve(c, s.users[0]!, s.tier, 1)).rejects.toMatchObject({ message: "tier_off_sale" });
    await q("update ticket_types set sale_end_at = null where id=$1", [s.tier]);
    await q("update events set status='cancelled' where id=$1", [s.event]);
    await expect(reserve(c, s.users[0]!, s.tier, 1)).rejects.toMatchObject({ message: "event_not_on_sale" });
  });

  it("unknown tier is a 404, not a crash", async () => {
    const s = await setup(10);
    const c = await newClient();
    await expect(reserve(c, s.users[0]!, "00000000-0000-0000-0000-000000000000", 1)).rejects.toMatchObject({ message: "tier_not_found", code: "TS404" });
    expect(s.users.length).toBe(1);
  });

  it("event capacity is a second ceiling across tiers (defence in depth)", async () => {
    const s = await setup(10, { users: 1 });
    await q("update events set capacity = 5 where id=$1", [s.event]);
    const c = await newClient();
    await expect(reserve(c, s.users[0]!, s.tier, 6)).rejects.toMatchObject({ message: "event_full" });
    await reserve(c, s.users[0]!, s.tier, 5);
  });

  it("choosing again REPLACES the user's previous hold and returns its stock", async () => {
    const s = await setup(10);
    const c = await newClient();
    const first = await reserve(c, s.users[0]!, s.tier, 4);
    expect((await q<{ h: number }>("select tier_held($1) h", [s.tier]))[0]!.h).toBe(4);
    const second = await reserve(c, s.users[0]!, s.tier, 2);
    expect(second.replaced_hold_id).toBe(first.hold_id);
    expect((await q<{ h: number }>("select tier_held($1) h", [s.tier]))[0]!.h).toBe(2);
    const old = await q<{ status: string }>("select status from inventory_holds where id=$1", [first.hold_id]);
    expect(old[0]!.status).toBe("released");
  });
});

async function newClient() {
  const { Client } = await import("pg");
  const c = new Client({ connectionString: process.env.SUPABASE_DB_URL });
  await c.connect();
  openClients.push(c);
  return c;
}
const openClients: import("pg").Client[] = [];
afterAll(async () => {
  await Promise.all(openClients.map((c) => c.end().catch(() => undefined)));
});
