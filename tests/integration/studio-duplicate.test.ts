import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PoolClient } from "pg";
import { closePool, expectError, inRollback, makeOrg, makeUser, makeVenue, uid, q } from "../helpers/db";

/** Should-have S3: duplicating an event copies what an organizer would retype, and none of the old event's history. */
beforeAll(async () => { await q("insert into app_settings values ('environment','local') on conflict (key) do update set value=excluded.value"); });
afterAll(closePool);

async function world(c: PoolClient) {
  // The fixtures below are dated with the database's now(), so the app clock must be the SAME moment: pinning it to a fixed past date made these tests
  // pass on the day they were written and fail a day or two later (a sale "started yesterday" is after a clock stuck at 30 November).
  await c.query("select set_config('app.now_override', $1, true)", [new Date().toISOString()]);
  const org = await makeOrg(c), other = await makeOrg(c);
  const owner = await makeUser(c, "Owner O"), manager = await makeUser(c, "Manager M"), viewer = await makeUser(c, "Viewer V"), foreign = await makeUser(c, "Foreign F"), buyer = await makeUser(c, "Buyer B");
  for (const [u, role] of [[owner, "owner"], [manager, "manager"], [viewer, "viewer"]] as const) await c.query("insert into organization_members values ($1,$2,$3)", [org, u.id, role]);
  await c.query("insert into organization_members values ($1,$2,'owner')", [other, foreign.id]);
  const venue = await makeVenue(c, 300, org);
  // a LIVE event with sold tickets, a promo code, a hold, and a lineup with a slot time
  const ev = (await c.query(
    `insert into events (organization_id, venue_id, slug, title, summary, description, category, tags, capacity, age_min, max_tickets_per_order, refund_policy, faq, status,
       starts_at, ends_at, doors_at, sales_start_at, sales_end_at, published_at)
     values ($1,$2,$3,'Original Night','A summary','A description','culture','{jazz,live}',300,18,4,'until_start','[{"q":"Q","a":"A"}]','published',
       now()+interval '30 days', now()+interval '30 days 4 hours', now()+interval '30 days -1 hour', now()-interval '1 day', now()+interval '29 days', now()) returning id, slug`,
    [org, venue, `dup-${uid()}`])).rows[0] as { id: string; slug: string };
  await c.query("insert into ticket_types (event_id, name, description, price_cents, quantity_total, quantity_sold, per_order_max, sort, sale_start_at, sale_end_at, is_active) values ($1,'Early','first',1500,100,40,4,0,now()-interval '1 day',now()+interval '5 days',false)", [ev.id]);
  await c.query("insert into ticket_types (event_id, name, description, price_cents, quantity_total, quantity_sold, per_order_max, sort) values ($1,'General',null,2500,200,10,6,1)", [ev.id]);
  const perf = (await c.query("insert into performers (name, kind) values ($1,'artist') returning id", ["Dup Probe " + uid()])).rows[0].id;
  await c.query("insert into event_performers (event_id, performer_id, role, slot_start, headliner) values ($1,$2,'Live',now()+interval '30 days',true)", [ev.id, perf]);
  await c.query("insert into promo_codes (event_id, code, kind, value) values ($1,'SAVE10','percent',10)", [ev.id]);
  return { org, other, owner, manager, viewer, foreign, venue, ev, perf, buyer };
}
const dup = (c: PoolClient, actor: string, event: string) => c.query("select public.duplicate_event($1,$2) r", [actor, event]).then((r) => r.rows[0].r as { id: string; slug: string; version: number; status: string });

describe("duplicate_event", () => {
  it("makes a draft at version 1 with the text, venue, tags and policy, and no dates", async () => {
    await inRollback(async (c) => {
      const w = await world(c);
      const r = await dup(c, w.owner.id, w.ev.id);
      expect(r).toMatchObject({ status: "draft", version: 1 });
      expect(r.slug).not.toBe(w.ev.slug);
      const e = (await c.query("select * from events where id=$1", [r.id])).rows[0];
      expect(e).toMatchObject({ title: "Original Night (copy)", summary: "A summary", description: "A description", category: "culture", capacity: 300, age_min: 18, max_tickets_per_order: 4, refund_policy: "until_start", organization_id: w.org, venue_id: w.venue, status: "draft", is_featured: false });
      expect(e.tags).toEqual(["jazz", "live"]);
      expect(e.faq).toEqual([{ q: "Q", a: "A" }]);
      for (const col of ["starts_at", "ends_at", "doors_at", "sales_start_at", "sales_end_at", "published_at", "cancelled_at"]) expect(e[col], col).toBeNull();
    });
  });

  it("copies the ticket types and the lineup but nothing sold, scheduled or promotional", async () => {
    await inRollback(async (c) => {
      const w = await world(c);
      const r = await dup(c, w.manager.id, w.ev.id);
      const tiers = (await c.query("select name, description, price_cents, quantity_total, quantity_sold, per_order_max, sort, is_active, sale_start_at, sale_end_at from ticket_types where event_id=$1 order by sort", [r.id])).rows;
      expect(tiers).toEqual([
        { name: "Early", description: "first", price_cents: 1500, quantity_total: 100, quantity_sold: 0, per_order_max: 4, sort: 0, is_active: true, sale_start_at: null, sale_end_at: null },
        { name: "General", description: null, price_cents: 2500, quantity_total: 200, quantity_sold: 0, per_order_max: 6, sort: 1, is_active: true, sale_start_at: null, sale_end_at: null },
      ]);
      const lineup = (await c.query("select performer_id, role, slot_start, headliner from event_performers where event_id=$1", [r.id])).rows;
      expect(lineup).toEqual([{ performer_id: w.perf, role: "Live", slot_start: null, headliner: true }]);
      for (const t of ["orders", "inventory_holds", "promo_codes", "tickets", "crew_plans"]) {
        expect(Number((await c.query(`select count(*) n from ${t} where event_id=$1`, [r.id])).rows[0].n), t).toBe(0);
      }
      // the original is untouched
      expect(Number((await c.query("select sum(quantity_sold) n from ticket_types where event_id=$1", [w.ev.id])).rows[0].n)).toBe(50);
      expect((await c.query("select status, title from events where id=$1", [w.ev.id])).rows[0]).toEqual({ status: "published", title: "Original Night" });
    });
  });

  it("is searchable text-wise, is audited, and a copy cannot publish until it has dates", async () => {
    await inRollback(async (c) => {
      const w = await world(c);
      const r = await dup(c, w.owner.id, w.ev.id);
      expect((await c.query("select search_text from events where id=$1", [r.id])).rows[0].search_text).toMatch(/original night/i);
      const a = (await c.query("select actor_id, metadata from audit_log where action='event.duplicated' and entity_id=$1", [r.id])).rows;
      expect(a).toHaveLength(1);
      expect(a[0].actor_id).toBe(w.owner.id);
      expect(a[0].metadata).toMatchObject({ from: w.ev.id, tiers: 2 });
      const blockers = (await c.query("select code from _publish_blockers($1)", [r.id])).rows.map((x) => x.code);
      expect(blockers.length).toBeGreaterThan(0);
      expect((await c.query("select public.publish_event($1,$2,$3) r", [w.owner.id, r.id, 1])).rows[0].r.ok).toBe(false);
    });
  });

  it("copying a copy keeps the slug short and unique, and two copies never collide", async () => {
    await inRollback(async (c) => {
      const w = await world(c);
      const a = await dup(c, w.owner.id, w.ev.id);
      const b = await dup(c, w.owner.id, w.ev.id);
      const aa = await dup(c, w.owner.id, a.id);
      expect(new Set([w.ev.slug, a.slug, b.slug, aa.slug]).size).toBe(4);
      expect(aa.slug).toMatch(/^dup-.*-copy-[0-9a-f]{8}$/);
      expect(aa.slug.match(/-copy-/g)).toHaveLength(1);
      expect((await c.query("select title from events where id=$1", [aa.id])).rows[0].title).toBe("Original Night (copy) (copy)");
    });
  });

  it("a viewer is refused (403), another organization sees nothing (404), an unknown event is 404", async () => {
    await inRollback(async (c) => {
      const w = await world(c);
      expect((await expectError(c, "select public.duplicate_event($1,$2)", [w.viewer.id, w.ev.id])).code).toBe("TS403");
      expect((await expectError(c, "select public.duplicate_event($1,$2)", [w.foreign.id, w.ev.id])).code).toBe("TS404");
      expect((await expectError(c, "select public.duplicate_event($1,$2)", [w.owner.id, "00000000-0000-0000-0000-000000000000"])).code).toBe("TS404");
      expect(Number((await c.query("select count(*) n from events where organization_id=$1", [w.org])).rows[0].n)).toBe(1);
    });
  });

  it("is not callable by signed-in users directly (service role only)", async () => {
    await inRollback(async (c) => {
      const w = await world(c);
      await c.query("set local role authenticated");
      await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: w.owner.id, role: "authenticated" })]);
      expect((await expectError(c, "select public.duplicate_event($1,$2)", [w.owner.id, w.ev.id])).message).toMatch(/permission denied/);
    });
  });
});
