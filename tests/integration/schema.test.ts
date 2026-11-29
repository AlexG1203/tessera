import { afterAll, describe, expect, it } from "vitest";
import { closePool, expectError, inRollback, makeDraftEvent, makeOrg, makeUser, makeVenue, q, uid } from "../helpers/db";

afterAll(closePool);

describe("schema — structure", () => {
  it("every public table has RLS enabled", async () => {
    const rows = await q("select tablename from pg_tables where schemaname='public' and not rowsecurity");
    expect(rows).toEqual([]);
  });

  it("there is no global role column on identity tables (R-02): roles live only in membership tables", async () => {
    // event_performers.role is a lineup label ("Headliner"), not a permission, so it is intentionally excluded.
    const rows = await q(
      "select table_name, column_name from information_schema.columns where table_schema='public' and table_name in ('profiles','organizations') and column_name in ('role','is_organizer','is_staff','user_role')",
    );
    expect(rows).toEqual([]);
    const roleTables = await q<{ table_name: string }>(
      "select table_name from information_schema.columns where table_schema='public' and column_name='role' order by 1",
    );
    expect(roleTables.map((r) => r.table_name)).toEqual(["event_performers", "event_staff", "organization_members"]);
  });
});

describe("helpers", () => {
  it("fee_cents matches the TypeScript formula for every price 0..100000", async () => {
    const { feeCents } = await import("@/lib/domain/pricing");
    const rows = await q<{ p: number; f: number }>("select g as p, public.fee_cents(g) as f from generate_series(0, 100000) g");
    expect(rows.length).toBe(100001);
    const bad = rows.filter((r) => r.f !== feeCents(r.p));
    expect(bad.slice(0, 5)).toEqual([]);
  });

  it("short_name hides the surname", async () => {
    const [r] = await q<{ a: string; b: string; c: string }>("select public.short_name('Maya Rusu') a, public.short_name('  Luca   Popa ') b, public.short_name('Cher') c");
    expect(r).toEqual({ a: "Maya R.", b: "Luca P.", c: "Cher" });
  });

  it("ticket codes match the documented format and are not trivially repeating", async () => {
    const rows = await q<{ c: string }>("select public.gen_ticket_code() c from generate_series(1, 500)");
    const re = /^TSR-[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}$/;
    expect(rows.every((r) => re.test(r.c))).toBe(true);
    expect(new Set(rows.map((r) => r.c)).size).toBeGreaterThan(495);
  });

  it("app_now can be overridden outside production, and ignores the override in production", async () => {
    await inRollback(async (c) => {
      await c.query("insert into app_settings values ('environment','local') on conflict (key) do update set value = excluded.value");
      await c.query("select set_config('app.now_override','2026-12-05T20:00:00+02', true)");
      expect((await c.query("select app_now()::text t")).rows[0].t).toMatch(/^2026-12-05 18:00:00/);
      await c.query("update app_settings set value='production' where key='environment'");
      const t = (await c.query("select app_now() t")).rows[0].t as Date;
      expect(Math.abs(t.getTime() - Date.now())).toBeLessThan(10_000); // real clock
    });
  });
});

describe("identity", () => {
  it("creating an auth user creates a profile with the display name; slug format enforced", async () => {
    await inRollback(async (c) => {
      const u = await makeUser(c, "Maya Rusu");
      const p = (await c.query("select display_name, email, is_platform_admin from profiles where id=$1", [u.id])).rows[0];
      expect(p.display_name).toBe("Maya Rusu");
      expect(p.email).toBe(u.email.toLowerCase());
      expect(p.is_platform_admin).toBe(false);
      const e = await expectError(c, "insert into organizations (name, slug) values ('Bad', 'Bad Slug!')");
      expect(e.code).toBe("23514");
    });
  });

  it("organization roles are limited to owner | manager | viewer, one row per member", async () => {
    await inRollback(async (c) => {
      const u = await makeUser(c);
      const org = await makeOrg(c);
      expect((await expectError(c, "insert into organization_members values ($1, $2, 'admin')", [org, u.id])).code).toBe("23514");
      await c.query("insert into organization_members (organization_id, user_id, role) values ($1, $2, 'viewer')", [org, u.id]);
      expect((await expectError(c, "insert into organization_members values ($1, $2, 'owner')", [org, u.id])).code).toBe("23505");
    });
  });
});

describe("catalog constraints", () => {
  it("a draft may be incomplete, but a published event must be fully formed", async () => {
    await inRollback(async (c) => {
      const id = await makeDraftEvent(c, await makeOrg(c));
      const e = await expectError(c, "update events set status='published' where id=$1", [id]);
      expect(e.code).toBe("23514");
      expect(e.constraint).toBe("events_publishable_shape");
    });
  });

  it("date rules: ends after starts; doors not after start; sales window ordered and inside the event", async () => {
    await inRollback(async (c) => {
      const id = await makeDraftEvent(c, await makeOrg(c));
      const violated = async (set: string) => (await expectError(c, `update events set ${set} where id=$1`, [id])).constraint;
      expect(await violated("starts_at='2027-01-02T20:00Z', ends_at='2027-01-02T19:00Z'")).toBe("events_dates_order");
      expect(await violated("starts_at='2027-01-02T20:00Z', doors_at='2027-01-02T21:00Z'")).toBe("events_doors_order");
      expect(await violated("sales_start_at='2027-01-02T20:00Z', sales_end_at='2027-01-02T19:00Z'")).toBe("events_sales_order");
      expect(await violated("ends_at='2027-01-02T20:00Z', sales_end_at='2027-01-02T21:00Z'")).toBe("events_sales_end_in_event");
    });
  });

  it("events: version bumps on every update; slug URL-safe; max per order bounded", async () => {
    await inRollback(async (c) => {
      const org = await makeOrg(c);
      const id = await makeDraftEvent(c, org);
      expect((await c.query("select version from events where id=$1", [id])).rows[0].version).toBe(1);
      await c.query("update events set summary='x' where id=$1", [id]);
      await c.query("update events set summary='y' where id=$1", [id]);
      expect((await c.query("select version from events where id=$1", [id])).rows[0].version).toBe(3);
      expect((await expectError(c, "insert into events (organization_id, slug, title) values ($1,'Bad Slug','Valid title')", [org])).code).toBe("23514");
      expect((await expectError(c, "update events set max_tickets_per_order=21 where id=$1", [id])).code).toBe("23514");
    });
  });

  it("search_text is maintained from title, tags, venue city and lineup (unaccented, lower-case)", async () => {
    await inRollback(async (c) => {
      const org = await makeOrg(c);
      const venue = await makeVenue(c, 500, org);
      const id = await makeDraftEvent(c, org);
      await c.query("update events set tags = array['techno','electronic'], venue_id=$2, title='Nocturne Ünderground' where id=$1", [id, venue]);
      const perf = (await c.query("insert into performers (name, kind) values ($1, 'artist') returning id", [`Mira Voss ${uid()}`])).rows[0].id;
      await c.query("insert into event_performers (event_id, performer_id, headliner) values ($1, $2, true)", [id, perf]);
      const t = (await c.query("select search_text from events where id=$1", [id])).rows[0].search_text as string;
      expect(t).toContain("nocturne underground");
      expect(t).toContain("techno");
      expect(t).toContain("bucharest");
      expect(t).toContain("mira voss");
    });
  });

  it("ticket types: sold never exceeds total, price non-negative, EUR only", async () => {
    await inRollback(async (c) => {
      const ev = await makeDraftEvent(c, await makeOrg(c));
      const base = "insert into ticket_types (event_id, name, price_cents, quantity_total, quantity_sold, currency) values ($1, 'General', $2, 10, $3, $4)";
      expect((await expectError(c, base, [ev, 2800, 11, "EUR"])).constraint).toBe("ticket_types_sold_in_range");
      expect((await expectError(c, base, [ev, -1, 0, "EUR"])).code).toBe("23514");
      expect((await expectError(c, base, [ev, 2800, 0, "USD"])).code).toBe("23514");
      await c.query(base, [ev, 2800, 10, "EUR"]); // sold == total is allowed (sold out)
    });
  });

  it("performers are unique by name; promo codes unique per event ignoring case; percent <= 100", async () => {
    await inRollback(async (c) => {
      const name = `Dup ${uid()}`;
      await c.query("insert into performers (name, kind) values ($1,'artist')", [name]);
      expect((await expectError(c, "insert into performers (name, kind) values ($1,'team')", [name])).code).toBe("23505");
      const ev = await makeDraftEvent(c, await makeOrg(c));
      await c.query("insert into promo_codes (event_id, code, kind, value) values ($1,'STAGE10','percent',10)", [ev]);
      expect((await expectError(c, "insert into promo_codes (event_id, code, kind, value) values ($1,'stage10','percent',10)", [ev])).code).toBe("23505");
      expect((await expectError(c, "insert into promo_codes (event_id, code, kind, value) values ($1,'BIG','percent',101)", [ev])).constraint).toBe("promo_percent_range");
    });
  });
});
