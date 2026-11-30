import { beforeAll, describe, expect, it } from "vitest";
import { runSeed } from "../../scripts/seed";
import { getEventBySlug } from "@/lib/db/event-detail";
import { q } from "../helpers/db";

/** The first row of a query, or a clear failure (a missing fixture row must not become undefined). */
async function one<T>(sql: string): Promise<T> {
  const [row] = await q<T>(sql);
  if (!row) throw new Error(`expected one row from: ${sql.slice(0, 60)}`);
  return row;
}

/** The event page's data, read the way a visitor reads it: through the anonymous client, against the seeded demo world. */
beforeAll(async () => {
  await runSeed({ reset: true, quiet: true, now: new Date("2026-11-30T12:00:00+02:00") });
});

describe("getEventBySlug", () => {
  it("returns the flagship event with venue, organizer, lineup and live tiers", async () => {
    const e = await getEventBySlug("nocturne-warehouse-07");
    expect(e).not.toBeNull();
    expect(e!.title).toBe("Nocturne: Warehouse 07");
    expect(e!.venue.city).toBe("Bucharest");
    expect(e!.organizer.slug).toBeTruthy();
    expect(e!.lineup.map((p) => p.name)).toContain("Mira Voss");
    expect(e!.saleState).toBe("on_sale");
    // headliners come first
    expect(e!.lineup[0]!.headliner).toBe(true);
  });

  it("prices are all-in (price + fee) and the Early Bird tier is honestly sold out", async () => {
    const e = (await getEventBySlug("nocturne-warehouse-07"))!;
    const ga = e.tiers.find((t) => t.name === "General Admission")!;
    expect(ga.allInCents).toBe(ga.priceCents + ga.feeCents);
    expect(ga.allInCents).toBe(2952);
    expect(ga.state).toBe("available");
    const early = e.tiers.find((t) => t.name.startsWith("Early"))!;
    expect(early.state).toBe("sold_out");
    expect(early.available).toBe(0);
  });

  it("an event whose every tier is sold out is 'sold_out', not 'on_sale'", async () => {
    const e = (await getEventBySlug("lowlight"))!;
    expect(e.tiers.every((t) => t.state === "sold_out")).toBe(true);
    expect(e.saleState).toBe("sold_out");
  });

  it("a completed event is readable but 'ended' and nothing is buyable", async () => {
    const { slug } = await one<{ slug: string }>("select slug from events where status = 'completed' order by starts_at limit 1");
    const e = (await getEventBySlug(slug))!;
    expect(e.status).toBe("completed");
    expect(e.saleState).toBe("ended");
    expect(e.tiers.some((t) => t.state === "available")).toBe(false);
  });

  it("an unknown slug, a malformed slug and a path-traversal attempt all give null", async () => {
    expect(await getEventBySlug("does-not-exist")).toBeNull();
    expect(await getEventBySlug("Bad Slug!")).toBeNull();
    expect(await getEventBySlug("../../etc/passwd")).toBeNull();
    expect(await getEventBySlug("a".repeat(500))).toBeNull();
    expect(await getEventBySlug("")).toBeNull();
  });

  it("a DRAFT is invisible to visitors", async () => {
    const { slug } = await one<{ slug: string }>(
      `insert into events (organization_id, slug, title, status)
       select id, 'secret-draft-' || substr(gen_random_uuid()::text, 1, 6), 'Secret draft', 'draft' from organizations limit 1 returning slug`,
    );
    expect(await getEventBySlug(slug)).toBeNull();
  });

  it("a tier's own sale window explains 'not started' (same coalesce rule as get_availability)", async () => {
    // (a new tier cannot be added: Nocturne is seeded at full capacity and the database refuses to oversell it)
    const { tid } = await one<{ tid: string }>(
      `select tt.id as tid from ticket_types tt join events e on e.id = tt.event_id
        where e.slug = 'nocturne-warehouse-07' and tt.name = 'General Admission'`,
    );
    try {
      // the clock the seed uses is the app clock (2026-11-30), so "later than the app clock" is what matters
      await q("update ticket_types set sale_start_at = public.app_now() + interval '2 days', sale_end_at = public.app_now() + interval '3 days' where id = $1", [tid]);
      const e = (await getEventBySlug("nocturne-warehouse-07"))!;
      const t = e.tiers.find((x) => x.id === tid)!;
      expect(t.onSale).toBe(false);
      expect(t.state).toBe("not_started");
      expect(t.saleStartsAt).not.toBeNull();
      // and once the window has passed it reads "ended"
      await q("update ticket_types set sale_start_at = public.app_now() - interval '3 days', sale_end_at = public.app_now() - interval '2 days' where id = $1", [tid]);
      const e2 = (await getEventBySlug("nocturne-warehouse-07"))!;
      expect(e2.tiers.find((x) => x.id === tid)!.state).toBe("ended");
    } finally {
      await q("update ticket_types set sale_start_at = null, sale_end_at = null where id = $1", [tid]);
    }
  });
});
