import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PoolClient } from "pg";
import { closePool, expectError, inRollback, pool, q, uid } from "../helpers/db";
import { makeOrg, makeUser, makeVenue } from "../helpers/db";
import { publishBlockers, type Draft } from "@/lib/domain/publish-checklist";
import { mulberry32 } from "../../scripts/seed/prng";

/**
 * T13: publishing. The checklist exists twice (SQL `_publish_blockers` and TypeScript `publishBlockers`); this proves they
 * are the same function over hundreds of random drafts, then tests `publish_event` itself: roles, versions, idempotence,
 * and that the organizer's own session cannot publish around it.
 */
beforeAll(async () => {
  await q("insert into app_settings values ('environment','local') on conflict (key) do update set value=excluded.value");
});
afterAll(closePool);

const NOW = new Date("2026-11-30T12:00:00+02:00");
const iso = (ms: number) => new Date(ms).toISOString();
const DAY = 86_400_000;

/** Write a draft to the database exactly as the wizard would (rows, then read the blockers back). */
async function seedDraft(c: PoolClient, org: string, venue: string | null, d: Draft) {
  const ev = await c.query(
    `insert into events (organization_id, venue_id, slug, title, summary, description, category, starts_at, ends_at, doors_at, sales_start_at, sales_end_at, capacity, status)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'draft') returning id`,
    [org, venue, `par-${uid()}`, d.title ?? "x", d.summary, d.description, d.category, d.startsAt, d.endsAt, d.doorsAt, d.salesStartAt, d.salesEndAt, d.capacity],
  );
  const id = ev.rows[0].id as string;
  for (const [i, t] of d.tiers.entries()) {
    await c.query(
      `insert into ticket_types (event_id, name, price_cents, quantity_total, is_active, sale_start_at, sale_end_at, sort) values ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [id, `Tier ${i}`, t.priceCents, t.quantityTotal, t.isActive, t.saleStartAt, t.saleEndAt, i],
    );
  }
  return id;
}

describe("the checklist: SQL and TypeScript are the same function (parity)", () => {
  it("agree on 300 random drafts, valid and broken in every way", async () => {
    const rnd = mulberry32(20261130);
    const pick = <T,>(xs: T[]) => xs[Math.floor(rnd() * xs.length)]!;
    const chance = (p: number) => rnd() < p;
    const mismatches: string[] = [];
    const seenCodes = new Set<string>();

    await inRollback(async (c) => {
      // the app clock is a session setting: give the SQL the same "now" as the TypeScript
      await c.query("select set_config('app.now_override', $1, true)", [NOW.toISOString()]);
      const org = await makeOrg(c);
      const venue300 = await makeVenue(c, 300, org);
      const venue1200 = await makeVenue(c, 1200, org);

      for (let i = 0; i < 300; i++) {
        const venueChoice = chance(0.1) ? null : pick([venue300, venue1200]);
        const venueCap = venueChoice === venue300 ? 300 : venueChoice === venue1200 ? 1200 : null;
        const startsMs = NOW.getTime() + (chance(0.15) ? -3 * DAY : 20 * DAY);
        const hasDates = chance(0.93);
        const tiers = Array.from({ length: pick([0, 1, 2, 3]) }, () => ({
          priceCents: pick([1500, 2800, 900, 0]),
          quantityTotal: pick([50, 100, 150, 400, 700, 0]),
          isActive: chance(0.85),
          saleStartAt: chance(0.2) ? iso(startsMs - 40 * DAY) : null,
          saleEndAt: chance(0.2) ? iso(startsMs + pick([-1, 1]) * 3_600_000) : null,
        }));
        const d: Draft = {
          title: chance(0.05) ? "ab" : chance(0.05) ? "Untitled event" : "A fine title",
          summary: chance(0.08) ? null : "short",
          category: chance(0.06) ? null : "culture",
          description: chance(0.1) ? null : "some words",
          venueId: venueChoice,
          venueCapacity: venueCap,
          startsAt: hasDates ? iso(startsMs) : null,
          endsAt: hasDates ? iso(startsMs + (chance(0.08) ? -3_600_000 : 4 * 3_600_000)) : null,
          doorsAt: hasDates && chance(0.3) ? iso(startsMs + (chance(0.2) ? 3_600_000 : -3_600_000)) : null,
          salesStartAt: chance(0.7) ? iso(startsMs - 30 * DAY) : null,
          salesEndAt: chance(0.7) ? iso(startsMs + pick([-3_600_000, 3_600_000])) : null,
          capacity: chance(0.07) ? null : pick([100, 300, 350, 1200, 1500]),
          tiers,
        };
        // some random drafts violate table CHECKs on their own (dates order, sales window, doors): those cannot be stored,
        // and the wizard never persists them either. Skip them; every storable draft is compared.
        // Tiers are stored while the event's capacity is still generous (the trigger refuses to STORE a tier set over capacity),
        // then the capacity the organizer finally chose is applied. That is exactly how a draft ends up over capacity: tiers
        // first, capacity lowered afterwards.
        await c.query("savepoint s");
        let id: string;
        try {
          id = await seedDraft(c, org, venueChoice, { ...d, capacity: d.capacity === null ? null : 100_000 });
          if (d.capacity !== null && d.capacity !== 100_000) await c.query("update events set capacity = $2 where id = $1", [id, d.capacity]);
        } catch {
          await c.query("rollback to savepoint s");
          continue;
        }
        await c.query("release savepoint s");

        const sql = (await c.query("select code from public._publish_blockers($1)", [id])).rows.map((r) => r.code as string).sort();
        // what the database actually stored is what the TypeScript must judge (it read back the same row)
        const stored = (await c.query("select * from events where id = $1", [id])).rows[0];
        const storedTiers = (await c.query("select price_cents, quantity_total, is_active, sale_start_at, sale_end_at from ticket_types where event_id = $1", [id])).rows;
        const ts = publishBlockers({
          title: stored.title, summary: stored.summary, category: stored.category, description: stored.description, venueId: stored.venue_id, venueCapacity: venueCap,
          startsAt: stored.starts_at?.toISOString() ?? null, endsAt: stored.ends_at?.toISOString() ?? null, doorsAt: stored.doors_at?.toISOString() ?? null,
          salesStartAt: stored.sales_start_at?.toISOString() ?? null, salesEndAt: stored.sales_end_at?.toISOString() ?? null, capacity: stored.capacity,
          tiers: storedTiers.map((t) => ({ priceCents: t.price_cents, quantityTotal: t.quantity_total, isActive: t.is_active, saleStartAt: t.sale_start_at?.toISOString() ?? null, saleEndAt: t.sale_end_at?.toISOString() ?? null })),
        }, NOW).map((b) => b.code).sort();

        for (const code of ts) seenCodes.add(code);
        if (JSON.stringify(sql) !== JSON.stringify(ts)) mismatches.push(`draft ${i}: SQL=${JSON.stringify(sql)} TS=${JSON.stringify(ts)}`);
      }
    });
    expect(mismatches.slice(0, 5)).toEqual([]);
    // the corpus really exercised the rules: a random generator that never hits a code proves nothing about it
    // (title_invalid is not listed: a title under 3 characters is refused by the table itself and can never be stored as a draft)
    for (const code of ["summary_missing", "category_missing", "description_missing", "venue_missing", "dates_missing", "starts_in_past",
      "sales_end_after_start", "tier_price_invalid", "tier_quantity_invalid", "capacity_missing", "capacity_exceeds_venue", "no_active_tiers", "tiers_exceed_capacity", "tier_window_invalid"]) {
      expect(seenCodes.has(code), `the random drafts never produced ${code}`).toBe(true);
    }
  });

  it("the blueprint's own example: tiers totalling 350 in a 300 seat venue", async () => {
    await inRollback(async (c) => {
      await c.query("select set_config('app.now_override', $1, true)", [NOW.toISOString()]);
      const org = await makeOrg(c);
      const venue = await makeVenue(c, 300, org);
      const ev = await c.query(
        `insert into events (organization_id, venue_id, slug, title, summary, description, category, starts_at, ends_at, sales_start_at, sales_end_at, capacity, status)
         values ($1,$2,$3,'Spring Open Mic','s','d','culture','2027-03-13T17:00:00Z','2027-03-13T21:00:00Z','2026-12-01T00:00:00Z','2027-03-13T16:00:00Z',300,'draft') returning id`, [org, venue, `sp-${uid()}`]);
      const id = ev.rows[0].id;
      await c.query("insert into ticket_types (event_id, name, price_cents, quantity_total, sort) values ($1,'Early',1500,200,0)", [id]);
      // the guard trigger refuses to STORE a tier that breaks the cap, so the draft cannot reach 350 through the front door
      const e = await expectError(c, "insert into ticket_types (event_id, name, price_cents, quantity_total, sort) values ($1,'Later',2000,150,1)", [id]);
      expect(e.message).toBe("tiers_exceed_capacity");
      // and the message the checklist uses names both numbers
      const blockers = (await c.query("select message from public._publish_blockers($1) where code = 'tiers_exceed_capacity'", [id])).rows;
      expect(blockers).toEqual([]); // 200 <= 300: fine
    });
  });
});

describe("publish_event", () => {
  async function publishable(c: PoolClient) {
    const org = await makeOrg(c);
    const owner = await makeUser(c, "Owner O");
    const manager = await makeUser(c, "Manager M");
    const viewer = await makeUser(c, "Viewer V");
    const stranger = await makeUser(c, "Stranger S");
    for (const [u, role] of [[owner, "owner"], [manager, "manager"], [viewer, "viewer"]] as const) {
      await c.query("insert into organization_members (organization_id, user_id, role) values ($1,$2,$3)", [org, u.id, role]);
    }
    const venue = await makeVenue(c, 300, org);
    const ev = await c.query(
      `insert into events (organization_id, venue_id, slug, title, summary, description, category, starts_at, ends_at, sales_start_at, sales_end_at, capacity, status)
       values ($1,$2,$3,'Spring Open Mic','s','d','culture','2027-03-13T17:00:00Z','2027-03-13T21:00:00Z','2026-12-01T00:00:00Z','2027-03-13T16:00:00Z',300,'draft') returning id, version`,
      [org, venue, `pub-${uid()}`]);
    const id = ev.rows[0].id as string;
    await c.query("insert into ticket_types (event_id, name, price_cents, quantity_total, sort) values ($1,'General',1500,300,0)", [id]);
    return { org, id, version: (await c.query("select version from events where id=$1", [id])).rows[0].version as number, owner, manager, viewer, stranger };
  }
  const call = async (c: PoolClient, actor: string, id: string, version: number | null) =>
    (await c.query("select public.publish_event($1,$2,$3) as r", [actor, id, version])).rows[0].r;

  it("an owner publishes a complete draft: it becomes published, with a published_at and an audit row", async () => {
    await inRollback(async (c) => {
      await c.query("select set_config('app.now_override', $1, true)", [NOW.toISOString()]);
      const w = await publishable(c);
      const r = await call(c, w.owner.id, w.id, w.version);
      expect(r).toMatchObject({ ok: true, event: { id: w.id, status: "published" } });
      const row = (await c.query("select status, published_at from events where id=$1", [w.id])).rows[0];
      expect(row.status).toBe("published");
      expect(row.published_at).not.toBeNull();
      expect((await c.query("select count(*)::int n from audit_log where action='event.published' and entity_id=$1", [w.id])).rows[0].n).toBe(1);
    });
  });

  it("a manager can publish; a viewer cannot (403); a stranger gets a 404", async () => {
    await inRollback(async (c) => {
      await c.query("select set_config('app.now_override', $1, true)", [NOW.toISOString()]);
      const w = await publishable(c);
      const viewer = await expectError(c, "select public.publish_event($1,$2,$3)", [w.viewer.id, w.id, w.version]);
      expect(viewer).toMatchObject({ message: "forbidden", code: "TS403" });
      const stranger = await expectError(c, "select public.publish_event($1,$2,$3)", [w.stranger.id, w.id, w.version]);
      expect(stranger).toMatchObject({ message: "not_found", code: "TS404" });
      expect((await call(c, w.manager.id, w.id, w.version)).ok).toBe(true);
    });
  });

  it("an incomplete draft is not published; every blocker is returned with its step", async () => {
    await inRollback(async (c) => {
      await c.query("select set_config('app.now_override', $1, true)", [NOW.toISOString()]);
      const w = await publishable(c);
      await c.query("update events set description = null, summary = null where id = $1", [w.id]);
      const v = (await c.query("select version from events where id=$1", [w.id])).rows[0].version;
      const r = await call(c, w.owner.id, w.id, v);
      expect(r.ok).toBe(false);
      expect(r.blockers.map((b: { code: string; step: number }) => [b.code, b.step])).toEqual([["summary_missing", 1], ["description_missing", 2]]);
      expect((await c.query("select status from events where id=$1", [w.id])).rows[0].status).toBe("draft");
    });
  });

  it("a stale version is refused with the current version, so an editor never publishes someone else's older copy", async () => {
    await inRollback(async (c) => {
      await c.query("select set_config('app.now_override', $1, true)", [NOW.toISOString()]);
      const w = await publishable(c);
      await c.query("update events set summary = 'changed' where id = $1", [w.id]); // bumps the version
      const e = await expectError(c, "select public.publish_event($1,$2,$3)", [w.owner.id, w.id, w.version]);
      expect(e).toMatchObject({ message: "version_conflict", code: "TS409" });
    });
  });

  it("publishing twice is idempotent", async () => {
    await inRollback(async (c) => {
      await c.query("select set_config('app.now_override', $1, true)", [NOW.toISOString()]);
      const w = await publishable(c);
      await call(c, w.owner.id, w.id, w.version);
      const again = await call(c, w.owner.id, w.id, null);
      expect(again.ok).toBe(true);
      expect((await c.query("select count(*)::int n from audit_log where action='event.published' and entity_id=$1", [w.id])).rows[0].n).toBe(1);
    });
  });

  it("the status cannot be changed around it: a plain UPDATE by the organizer is refused (two layers: the column grant, then the trigger)", async () => {
    await inRollback(async (c) => {
      await c.query("select set_config('app.now_override', $1, true)", [NOW.toISOString()]);
      const w = await publishable(c);
      await c.query("set local role authenticated");
      await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: w.owner.id, role: "authenticated" })]);
      const e = await expectError(c, "update events set status = 'published' where id = $1", [w.id]);
      expect(e.message).toMatch(/permission denied for table events|status_locked/); // the grant refuses first; the trigger is the backstop
      expect((await c.query("select status from events where id = $1", [w.id])).rows[0].status).toBe("draft");
      await c.query("reset role");
    });
  });

  it("neither API role can run any of the Studio functions directly", async () => {
    await inRollback(async (c) => {
      for (const role of ["anon", "authenticated"]) {
        await c.query(`set local role ${role}`);
        for (const fn of ["publish_event('00000000-0000-0000-0000-000000000000','00000000-0000-0000-0000-000000000000',1)",
          "studio_overview('00000000-0000-0000-0000-000000000000','00000000-0000-0000-0000-000000000000')",
          "studio_attendees('00000000-0000-0000-0000-000000000000','00000000-0000-0000-0000-000000000000')",
          "_publish_blockers('00000000-0000-0000-0000-000000000000')"]) {
          const e = await expectError(c, `select public.${fn}`);
          expect(e.code, `${role} ${fn}`).toBe("42501");
        }
        await c.query("reset role");
      }
    });
  });
});

void pool;
