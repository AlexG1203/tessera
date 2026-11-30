import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closePool, expectError, inRollback, makeOrg, uid, q } from "../helpers/db";

/** Should-have S8: event_points returns coordinates only for published events whose venue has them, and only for the ids it is given. */
beforeAll(async () => { await q("insert into app_settings values ('environment','local') on conflict (key) do update set value=excluded.value"); });
afterAll(closePool);

describe("event_points", () => {
  it("returns published events with coordinates, skips drafts and venues without them, and ignores ids it was not given", async () => {
    await inRollback(async (c) => {
      const org = await makeOrg(c);
      const withGeo = (await c.query("insert into venues (organization_id, name, city, capacity, lat, lng) values ($1,'Geo Hall','Sibiu',200,45.798300,24.125600) returning id", [org])).rows[0].id;
      const noGeo = (await c.query("insert into venues (organization_id, name, city, capacity) values ($1,'Nowhere Hall','Sibiu',200) returning id", [org])).rows[0].id;
      const mk = async (venue: string, status: string) => (await c.query(
        `insert into events (organization_id, venue_id, slug, title, summary, description, category, capacity, status, starts_at, ends_at, sales_start_at, sales_end_at, published_at)
         values ($1,$2,$3,'Point probe','s','d','culture',200,$4, now()+interval '9 days', now()+interval '9 days 3 hours', now()-interval '1 day', now()+interval '8 days', now()) returning id`,
        [org, venue, `pt-${uid()}`, status])).rows[0].id as string;
      const a = await mk(withGeo, "published"), b = await mk(noGeo, "published"), d = await mk(withGeo, "draft"), other = await mk(withGeo, "published");
      const rows = (await c.query("select * from event_points($1)", [[a, b, d]])).rows;
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ event_id: a, venue_name: "Geo Hall", city: "Sibiu" });
      expect(Number(rows[0].lat)).toBeCloseTo(45.7983, 4);
      expect(Number(rows[0].lng)).toBeCloseTo(24.1256, 4);
      expect(rows.map((r: { event_id: string }) => r.event_id)).not.toContain(other);
      expect((await c.query("select * from event_points($1)", [null])).rows).toHaveLength(0);
      expect((await c.query("select * from event_points($1)", [[]])).rows).toHaveLength(0);
    });
  });

  it("is service-role only", async () => {
    await inRollback(async (c) => {
      for (const role of ["anon", "authenticated"]) {
        await c.query("reset role");
        await c.query(`set local role ${role}`);
        expect((await expectError(c, "select * from event_points($1)", [[]])).message, role).toMatch(/permission denied/);
      }
    });
  });
});
