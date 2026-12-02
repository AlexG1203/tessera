import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PoolClient } from "pg";
import { closePool, expectError, inRollback, makeOrg, makeVenue, uid, q } from "../helpers/db";

/** Should-have S2: the public organizer page's data. Same rows as Explore, narrowed to one organization, and nothing unpublished. */
beforeAll(async () => { await q("insert into app_settings values ('environment','local') on conflict (key) do update set value=excluded.value"); });
afterAll(closePool);

/** Two organizations: A with a live event, an ended event, a draft and a sold-out event; B with one live event. */
async function world(c: PoolClient) {
  // The fixtures below are dated with the database's now(), so the app clock must be the SAME moment: pinning it to a fixed past date made these tests
  // pass on the day they were written and fail a day or two later (a sale "started yesterday" is after a clock stuck at 30 November).
  await c.query("select set_config('app.now_override', $1, true)", [new Date().toISOString()]);
  const a = await makeOrg(c), b = await makeOrg(c);
  const slugA = (await c.query("select slug from organizations where id=$1", [a])).rows[0].slug as string;
  const venue = await makeVenue(c, 300, a);
  const make = async (org: string, title: string, status: "published" | "draft", days: number, qty = 100, sold = 0) => {
    const e = status === "draft"
      ? await c.query("insert into events (organization_id, slug, title) values ($1,$2,$3) returning id", [org, `o-${uid()}`, title])
      : await c.query(
        `insert into events (organization_id, venue_id, slug, title, summary, description, category, capacity, status, starts_at, ends_at, sales_start_at, sales_end_at, published_at)
         values ($1,$2,$3,$4,'s','d','culture',300,'published', now() + make_interval(days => $5), now() + make_interval(days => $5, hours => 3), now() - interval '40 days', now() + make_interval(days => $5), now()) returning id`,
        [org, venue, `o-${uid()}`, title, days]);
    if (status === "published") await c.query("insert into ticket_types (event_id, name, price_cents, quantity_total, quantity_sold) values ($1,'General',2000,$2,$3)", [e.rows[0].id, qty, sold]);
    return e.rows[0].id as string;
  };
  const live = await make(a, "A Live", "published", 10);
  const soldOut = await make(a, "A Sold Out", "published", 12, 50, 50);
  const draft = await make(a, "A Draft", "draft", 0);
  const ended = await make(a, "A Ended", "published", -5);
  const other = await make(b, "B Live", "published", 9);
  return { a, b, slugA, live, soldOut, draft, ended, other };
}

describe("org_events", () => {
  it("returns the organizer's upcoming published events, soonest first, with the same prices and availability as Explore", async () => {
    await inRollback(async (c) => {
      const w = await world(c);
      const mine = (await c.query("select * from org_events($1)", [w.slugA])).rows;
      expect(mine.map((r) => r.title)).toEqual(["A Live", "A Sold Out"]);
      const explore = (await c.query("select * from search_events(p_limit => 50)")).rows;
      for (const r of mine) {
        const same = explore.find((x) => x.event_id === r.event_id);
        expect(same, r.title).toBeDefined();
        expect([r.from_all_in_cents, r.sold_out, r.cheapest_tier_left]).toEqual([same.from_all_in_cents, same.sold_out, same.cheapest_tier_left]);
      }
      expect(mine[0]).toMatchObject({ from_all_in_cents: 2000 + Number((await c.query("select fee_cents(2000) f")).rows[0].f), sold_out: false });
      expect(mine[1]).toMatchObject({ sold_out: true });
    });
  });

  it("never includes another organization's events, a draft, or an event that has ended", async () => {
    await inRollback(async (c) => {
      const w = await world(c);
      const ids = (await c.query("select event_id from org_events($1)", [w.slugA])).rows.map((r) => r.event_id);
      expect(ids).toContain(w.live);
      for (const id of [w.other, w.draft, w.ended]) expect(ids).not.toContain(id);
    });
  });

  it("a suspended organization shows nothing, and an unknown or hostile slug is just empty", async () => {
    await inRollback(async (c) => {
      const w = await world(c);
      await c.query("update organizations set status='suspended' where id=$1", [w.a]);
      expect((await c.query("select * from org_events($1)", [w.slugA])).rows).toHaveLength(0);
      for (const odd of ["does-not-exist", "", "x' or '1'='1", "%"]) expect((await c.query("select * from org_events($1)", [odd])).rows, odd).toHaveLength(0);
    });
  });

  it("is service-role only: signed-in and anonymous callers cannot execute it", async () => {
    await inRollback(async (c) => {
      for (const role of ["anon", "authenticated"]) {
        await c.query("reset role");
        await c.query(`set local role ${role}`);
        expect((await expectError(c, "select * from org_events('anything')")).message, role).toMatch(/permission denied/);
      }
    });
  });
});
