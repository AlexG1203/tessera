import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PoolClient } from "pg";
import { closePool, expectError, inRollback, makeOrg, makeUser, makeVenue, q, uid } from "../helpers/db";

/**
 * The organizer's WRITES, as the real API role with the real JWT claims (the same path the route handlers use): version
 * conflicts, the capacity rule from the blueprint (350 tiers in a 300 seat venue), the price lock, and who may write at all.
 */
beforeAll(async () => { await q("insert into app_settings values ('environment','local') on conflict (key) do update set value=excluded.value"); });
afterAll(closePool);

async function world(c: PoolClient) {
  // The fixtures below are dated with the database's now(), so the app clock must be the SAME moment: pinning it to a fixed past date made these tests
  // pass on the day they were written and fail a day or two later (a sale "started yesterday" is after a clock stuck at 30 November).
  await c.query("select set_config('app.now_override', $1, true)", [new Date().toISOString()]);
  const org = await makeOrg(c), other = await makeOrg(c);
  const owner = await makeUser(c, "Owner O"), manager = await makeUser(c, "Manager M"), viewer = await makeUser(c, "Viewer V"), foreign = await makeUser(c, "Foreign F");
  for (const [u, role] of [[owner, "owner"], [manager, "manager"], [viewer, "viewer"]] as const) await c.query("insert into organization_members values ($1,$2,$3)", [org, u.id, role]);
  await c.query("insert into organization_members values ($1,$2,'owner')", [other, foreign.id]);
  const venue = await makeVenue(c, 300, org);
  return { org, other, owner, manager, viewer, foreign, venue };
}
async function as(c: PoolClient, userId: string) {
  await c.query("reset role");
  await c.query("set local role authenticated");
  await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: userId, role: "authenticated" })]);
}
const asService = (c: PoolClient) => c.query("reset role");

/** Publish a draft the way the service does (the publish function is covered in publish.test.ts), with every field the shape check needs. */
async function goLive(c: PoolClient, eventId: string, venue: string) {
  await c.query("reset role");
  await c.query(`update events set status='published', venue_id=$2, category='culture', summary='s', description='d', capacity=300,
    starts_at=now()+interval '30 days', ends_at=now()+interval '30 days 4 hours', sales_start_at=now()-interval '1 day', sales_end_at=now()+interval '29 days', published_at=now() where id=$1`, [eventId, venue]);
}

async function draft(c: PoolClient, w: Awaited<ReturnType<typeof world>>, who = w.owner.id) {
  await as(c, who);
  const r = await c.query("insert into events (organization_id, slug, title) values ($1,$2,'Untitled event') returning id, version", [w.org, `st-${uid()}`]);
  return r.rows[0] as { id: string; version: number };
}

describe("creating and autosaving a draft", () => {
  it("an owner and a manager can create a draft; it starts at version 1 and as a draft whatever they try", async () => {
    await inRollback(async (c) => {
      const w = await world(c);
      for (const who of [w.owner.id, w.manager.id]) {
        const d = await draft(c, w, who);
        expect(d.version).toBe(1);
        expect((await c.query("select status from events where id=$1", [d.id])).rows[0].status).toBe("draft");
      }
    });
  });

  it("a viewer cannot create one, and nobody can create a draft in another organization", async () => {
    await inRollback(async (c) => {
      const w = await world(c);
      await as(c, w.viewer.id);
      expect((await expectError(c, "insert into events (organization_id, slug, title) values ($1,$2,'Untitled event')", [w.org, `v-${uid()}`])).message).toMatch(/row-level security|permission/);
      await as(c, w.foreign.id);
      expect((await expectError(c, "insert into events (organization_id, slug, title) values ($1,$2,'Untitled event')", [w.org, `f-${uid()}`])).message).toMatch(/row-level security|permission/);
    });
  });

  it("studio_update_event saves only the fields sent, bumps the version, and a stale version is a conflict that names the current one", async () => {
    await inRollback(async (c) => {
      const w = await world(c);
      const d = await draft(c, w);
      const r = (await c.query("select public.studio_update_event($1,$2,$3) r", [d.id, 1, JSON.stringify({ title: "Spring Open Mic", summary: "Open stage night" })])).rows[0].r;
      expect(r).toMatchObject({ id: d.id, version: 2 });
      const row = (await c.query("select title, summary, description from events where id=$1", [d.id])).rows[0];
      expect(row).toMatchObject({ title: "Spring Open Mic", summary: "Open stage night", description: null }); // untouched field stays
      const e = await expectError(c, "select public.studio_update_event($1,$2,$3)", [d.id, 1, JSON.stringify({ title: "Stale edit" })]);
      expect(e).toMatchObject({ message: "version_conflict", code: "TS409" });
      expect((await c.query("select title from events where id=$1", [d.id])).rows[0].title).toBe("Spring Open Mic"); // nothing overwritten
    });
  });

  it("a viewer's and a foreign organizer's save change NOTHING (they cannot even see a draft that is not theirs)", async () => {
    await inRollback(async (c) => {
      const w = await world(c);
      const d = await draft(c, w);
      for (const who of [w.viewer.id, w.foreign.id]) {
        await as(c, who);
        const e = await expectError(c, "select public.studio_update_event($1,$2,$3)", [d.id, 1, JSON.stringify({ title: "Hijacked" })]);
        expect(["not_found", "version_conflict"]).toContain(e.message === "version_conflict" ? "version_conflict" : e.message);
      }
      await asService(c);
      expect((await c.query("select title, version from events where id=$1", [d.id])).rows[0]).toMatchObject({ title: "Untitled event", version: 1 });
    });
  });

  it("cannot write status, version or is_featured through autosave (not part of the function, and the guards refuse a direct write)", async () => {
    await inRollback(async (c) => {
      const w = await world(c);
      const d = await draft(c, w);
      const r = (await c.query("select public.studio_update_event($1,$2,$3) r", [d.id, 1, JSON.stringify({ status: "published", version: 99, is_featured: true, title: "Fine title" })])).rows[0].r;
      await asService(c);
      const row = (await c.query("select status, version, is_featured from events where id=$1", [d.id])).rows[0];
      expect(row).toMatchObject({ status: "draft", version: r.version, is_featured: false });
      expect(r.version).toBe(2);
    });
  });
});

describe("version only moves on a real edit", () => {
  it("changing the lineup (which refreshes search_text) does NOT bump the version, so the next autosave is not a false conflict", async () => {
    await inRollback(async (c) => {
      const w = await world(c);
      const d = await draft(c, w);
      await asService(c);
      const perf = (await c.query("insert into performers (name, kind) values ($1, 'artist') returning id", ["Version Probe " + uid()])).rows[0].id;
      const before = (await c.query("select version from events where id=$1", [d.id])).rows[0].version;
      await c.query("insert into event_performers (event_id, performer_id) values ($1,$2)", [d.id, perf]);
      await c.query("select public.refresh_event_search_text($1)", [d.id]);
      expect((await c.query("select version from events where id=$1", [d.id])).rows[0].version).toBe(before);
      await as(c, w.owner.id);
      const r = (await c.query("select public.studio_update_event($1,$2,$3) r", [d.id, before, JSON.stringify({ title: "Still saves" })])).rows[0].r;
      expect(r.version).toBe(before + 1);
    });
  });
  it("a real edit still bumps it by exactly one", async () => {
    await inRollback(async (c) => {
      const w = await world(c);
      const d = await draft(c, w);
      await c.query("select public.studio_update_event($1,$2,$3)", [d.id, 1, JSON.stringify({ summary: "x" })]);
      expect((await c.query("select version from events where id=$1", [d.id])).rows[0].version).toBe(2);
    });
  });
});

describe("tickets: the blueprint's capacity rule, enforced for the organizer's own session", () => {
  it("tiers totalling 350 in a 300 seat venue are refused with the numbers; correcting to 300 passes", async () => {
    await inRollback(async (c) => {
      const w = await world(c);
      const d = await draft(c, w);
      await c.query("select public.studio_update_event($1,$2,$3)", [d.id, 1, JSON.stringify({ venue_id: w.venue, capacity: 300 })]);
      await c.query("insert into ticket_types (event_id, name, price_cents, quantity_total, sort) values ($1,'Early Bird',1500,100,0)", [d.id]);
      await c.query("insert into ticket_types (event_id, name, price_cents, quantity_total, sort) values ($1,'General',2000,150,1)", [d.id]);
      const e = await expectError(c, "insert into ticket_types (event_id, name, price_cents, quantity_total, sort) values ($1,'Late',2500,100,2)", [d.id]);
      expect(e).toMatchObject({ message: "tiers_exceed_capacity", code: "TS422" });
      expect((e as unknown as { detail: string }).detail).toBe("350 > 300");
      await c.query("insert into ticket_types (event_id, name, price_cents, quantity_total, sort) values ($1,'Late',2500,50,2)", [d.id]); // 300 exactly
    });
  });

  it("a tier cannot be created as sold or inactive, and sold counts cannot be edited", async () => {
    await inRollback(async (c) => {
      const w = await world(c);
      const d = await draft(c, w);
      const t = (await c.query("insert into ticket_types (event_id, name, price_cents, quantity_total) values ($1,'General',2000,100) returning id, quantity_sold, is_active", [d.id])).rows[0];
      expect(t).toMatchObject({ quantity_sold: 0, is_active: true });
      const e = await expectError(c, "update ticket_types set quantity_sold = 50 where id = $1", [t.id]);
      expect(e.message).toMatch(/permission denied|field_locked/);
    });
  });

  it("a viewer and a foreign organizer cannot add or edit tiers", async () => {
    await inRollback(async (c) => {
      const w = await world(c);
      const d = await draft(c, w);
      const t = (await c.query("insert into ticket_types (event_id, name, price_cents, quantity_total) values ($1,'General',2000,100) returning id", [d.id])).rows[0];
      for (const who of [w.viewer.id, w.foreign.id]) {
        await as(c, who);
        expect((await expectError(c, "insert into ticket_types (event_id, name, price_cents, quantity_total) values ($1,'Sneaky',2000,10)", [d.id])).message).toMatch(/row-level security/);
        const upd = await c.query("update ticket_types set price_cents = 1 where id = $1", [t.id]);
        expect(upd.rowCount).toBe(0); // not visible to write: zero rows
      }
    });
  });

  it("once a ticket has been ordered the price is locked, quantity cannot drop below sold, and the tier cannot be deleted", async () => {
    await inRollback(async (c) => {
      const w = await world(c);
      const d = await draft(c, w);
      const t = (await c.query("insert into ticket_types (event_id, name, price_cents, quantity_total) values ($1,'General',2000,100) returning id", [d.id])).rows[0];
      await goLive(c, d.id, w.venue);
      const buyer = await makeUser(c, "Buyer B");
      await c.query("insert into inventory_holds (event_id,user_id,expires_at) values ($1,$2,public.app_now()+interval '1 hour')", [d.id, buyer.id]);
      const hold = (await c.query("select id from inventory_holds where event_id=$1", [d.id])).rows[0].id;
      const item = (await c.query("insert into inventory_hold_items (hold_id,ticket_type_id,quantity) values ($1,$2,2) returning id", [hold, t.id])).rows[0].id;
      const order = (await c.query("insert into orders (user_id,event_id,status,subtotal_cents,fee_cents,total_cents,hold_id,hold_item_id,idempotency_key) values ($1,$2,'pending',4000,240,4240,$3,$4,$5) returning id", [buyer.id, d.id, hold, item, "key-" + uid() + "-0000"])).rows[0].id;
      await c.query("insert into order_items (order_id,ticket_type_id,quantity,unit_price_cents,unit_fee_cents) values ($1,$2,2,2000,120)", [order, t.id]);
      await as(c, w.owner.id);
      expect((await expectError(c, "update ticket_types set price_cents = 1000 where id = $1", [t.id])).message).toBe("price_locked");
      expect((await expectError(c, "update ticket_types set quantity_total = 1 where id = $1", [t.id])).message).toBe("quantity_below_sold");
      expect((await expectError(c, "delete from ticket_types where id = $1", [t.id])).message).toBe("tier_in_use");
      await c.query("update ticket_types set name = 'General Admission' where id = $1", [t.id]); // a harmless edit still works
    });
  });
});

describe("set_ticket_type_active", () => {
  it("switching a tier off releases the buyers' unprotected holds, and puts the seats back on sale", async () => {
    await inRollback(async (c) => {
      const w = await world(c);
      const d = await draft(c, w);
      const t = (await c.query("insert into ticket_types (event_id, name, price_cents, quantity_total) values ($1,'General',2000,10) returning id", [d.id])).rows[0];
      await asService(c);
      await goLive(c, d.id, w.venue);
      const buyer = await makeUser(c, "Buyer B");
      await c.query("select public.reserve_inventory($1,$2,3,600)", [buyer.id, t.id]);
      expect((await c.query("select public.tier_held($1) h", [t.id])).rows[0].h).toBe(3);
      const r = (await c.query("select public.set_ticket_type_active($1,$2,false) r", [w.owner.id, t.id])).rows[0].r;
      expect(r).toMatchObject({ active: false, released_holds: 1 });
      expect((await c.query("select public.tier_held($1) h", [t.id])).rows[0].h).toBe(0);
      expect((await c.query("select is_active from ticket_types where id=$1", [t.id])).rows[0].is_active).toBe(false);
    });
  });

  it("only an owner or manager may switch a tier; others get 403 or 404", async () => {
    await inRollback(async (c) => {
      const w = await world(c);
      const d = await draft(c, w);
      const t = (await c.query("insert into ticket_types (event_id, name, price_cents, quantity_total) values ($1,'General',2000,10) returning id", [d.id])).rows[0];
      await asService(c);
      expect(await expectError(c, "select public.set_ticket_type_active($1,$2,false)", [w.viewer.id, t.id])).toMatchObject({ message: "forbidden", code: "TS403" });
      expect(await expectError(c, "select public.set_ticket_type_active($1,$2,false)", [w.foreign.id, t.id])).toMatchObject({ message: "not_found", code: "TS404" });
      await c.query("select public.set_ticket_type_active($1,$2,false)", [w.manager.id, t.id]);
    });
  });
});

describe("venues", () => {
  it("an owner can add a venue to their organization; a viewer and a foreign organizer cannot", async () => {
    await inRollback(async (c) => {
      const w = await world(c);
      await as(c, w.owner.id);
      await c.query("insert into venues (organization_id, name, city, capacity) values ($1,'Cluj Cultural Hall','Cluj-Napoca',300)", [w.org]);
      for (const who of [w.viewer.id, w.foreign.id]) {
        await as(c, who);
        expect((await expectError(c, "insert into venues (organization_id, name, city, capacity) values ($1,'Nope','Cluj-Napoca',300)", [w.org])).message).toMatch(/row-level security/);
      }
    });
  });
});
