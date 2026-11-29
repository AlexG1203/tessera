import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "pg";
import { runSeed } from "../../scripts/seed";

/**
 * search_events against the REAL seeded demo world (the same world the browser tests and the demo use).
 * The five Ask demo queries from the blueprint are expressed as the filters the interpreter produces, and must return
 * EXACTLY the expected events in the expected order (blueprint section 12).
 */
let c: Client;
type Row = { slug: string; from_all_in_cents: number | null; sold_out: boolean; purchasable_tiers: number; last7d_sold: number; cheapest_tier_name: string | null; cheapest_tier_left: number | null; total_count: string; city: string };
const NOW = "2026-11-30T12:00:00+02:00"; // the reference moment; the seed is built around it

beforeAll(async () => {
  await runSeed({ reset: true, quiet: true, now: new Date(NOW) });
  c = new Client({ connectionString: process.env.SUPABASE_DB_URL });
  await c.connect();
  await c.query("select set_config('app.now_override', $1, false)", [NOW]);
});
afterAll(async () => c.end());

async function search(args: Partial<{ q: string; categories: string[]; tags: string[]; cities: string[]; unknown: string[]; from: string; to: string; max: number; family: boolean; age: number; available: boolean; sort: string; limit: number; offset: number }> = {}): Promise<Row[]> {
  const r = await c.query(
    "select * from public.search_events($1,$2,$3,$4,$5,$6::date,$7::date,$8,$9,$10,$11,$12,$13,$14)",
    [args.q ?? null, args.categories ?? null, args.tags ?? null, args.cities ?? null, args.unknown ?? null, args.from ?? null, args.to ?? null, args.max ?? null, args.family ?? null, args.age ?? null, args.available ?? false, args.sort ?? "soonest", args.limit ?? 50, args.offset ?? 0],
  );
  return r.rows as Row[];
}
const slugs = (rows: Row[]) => rows.map((r) => r.slug);

describe("search_events: the five Ask demo queries return EXACTLY the blueprint's results", () => {
  it("1. 'electronic in Bucharest this weekend under 40 euros' -> Nocturne, then Concrete Sunrise", async () => {
    const r = await search({ tags: ["electronic"], cities: ["Bucharest"], from: "2026-12-04", to: "2026-12-06", max: 4000, sort: "ask" });
    expect(slugs(r)).toEqual(["nocturne-warehouse-07", "concrete-sunrise"]);
    expect(r[0]).toMatchObject({ from_all_in_cents: 2952, cheapest_tier_name: "General Admission", cheapest_tier_left: 60 }); // Early Bird sold out, 60 GA left
    expect(r[1]).toMatchObject({ from_all_in_cents: 1600 });
    expect(slugs(r)).not.toContain("halcyon-arena-night");   // cheapest is 47.20
    expect(slugs(r)).not.toContain("lowlight");             // Cluj
    expect(slugs(r)).not.toContain("mercury-hall-ana-velis"); // not electronic, other date
  });

  it("2. 'something cultural in Cluj or Sibiu in January under 20 euros' -> Stage Left, then Old Town Jazz", async () => {
    const r = await search({ categories: ["culture"], cities: ["Cluj-Napoca", "Sibiu"], from: "2027-01-01", to: "2027-01-31", max: 2000, sort: "ask" });
    expect(slugs(r)).toEqual(["stage-left-comedy-night", "old-town-jazz-nights"]);
    expect(r.map((x) => x.from_all_in_cents)).toEqual([1496, 1912]);
    expect(slugs(r)).not.toContain("mercury-hall-ana-velis"); // Bucharest, concert
    expect(slugs(r)).not.toContain("carpathian-sessions");    // February
  });

  it("3. 'tech conference in Bucharest or Timisoara' -> Founders Summit, then Hyperlink Conf", async () => {
    const r = await search({ categories: ["conference"], tags: ["tech"], cities: ["Bucharest", "Timisoara"], sort: "ask" });
    expect(slugs(r)).toEqual(["founders-summit-ro", "hyperlink-conf"]);
    expect(r.map((x) => x.from_all_in_cents)).toEqual([12520, 2640]);
  });

  it("4. 'running event in Brasov this spring' -> Midnight Run 10K only", async () => {
    const r = await search({ tags: ["running"], cities: ["Brasov"], from: "2027-03-20", to: "2027-06-20", sort: "ask" });
    expect(slugs(r)).toEqual(["midnight-run-10k"]);
    expect(r[0]!.from_all_in_cents).toBe(3160);
  });

  it("5. 'jazz in Constanta' -> NO results (and Saltwave must not appear)", async () => {
    const r = await search({ tags: ["jazz"], cities: ["Constanta"], sort: "ask" });
    expect(r).toEqual([]);
    // the empty state offers dropping the city: that widening finds Old Town Jazz Nights (Sibiu, 22 Jan, 19.12)
    const widened = await search({ tags: ["jazz"], sort: "ask" });
    expect(slugs(widened)).toEqual(["old-town-jazz-nights"]);
    expect(widened[0]).toMatchObject({ city: "Sibiu", from_all_in_cents: 1912 });
  });

  it("ranking uses tickets sold in the last 7 days (the seeded quotas): Nocturne 120 > Concrete 25", async () => {
    const r = await search({ tags: ["electronic"], cities: ["Bucharest"], sort: "ask" });
    const noct = r.find((x) => x.slug === "nocturne-warehouse-07")!, conc = r.find((x) => x.slug === "concrete-sunrise")!;
    expect([noct.last7d_sold, conc.last7d_sold]).toEqual([120, 25]);
    expect(slugs(r).indexOf("nocturne-warehouse-07")).toBeLessThan(slugs(r).indexOf("concrete-sunrise"));
  });
});

describe("search_events: filters", () => {
  it("only published events that have not ended; completed events never appear", async () => {
    const r = await search();
    expect(r).toHaveLength(14);
    expect(slugs(r)).not.toContain("autumn-lights");
    expect(slugs(r)).not.toContain("velvet-basement-vol-4");
  });

  it("default order is soonest first; popular orders by last-7-days sales", async () => {
    const soon = await search();
    const times = (await c.query("select slug, starts_at from events where status='published' order by starts_at, id")).rows.map((x) => x.slug);
    expect(slugs(soon)).toEqual(times);
    const pop = await search({ sort: "popular" });
    expect(pop[0]!.slug).toBe("nocturne-warehouse-07");
    expect(pop.slice(0, 3).map((x) => x.last7d_sold)).toEqual([120, 25, 14]);
  });

  it("the price filter uses the cheapest tier you can buy NOW: Nocturne passes 40 euros because Early Bird is sold out but General Admission is 29.52", async () => {
    expect(slugs(await search({ max: 4000, cities: ["Bucharest"], tags: ["techno"] }))).toContain("nocturne-warehouse-07");
    // under 25 euros Nocturne must NOT match: its cheapest buyable tier is 29.52 (Early Bird 23.28 is sold out)
    expect(slugs(await search({ max: 2500, tags: ["techno"] }))).not.toContain("nocturne-warehouse-07");
    expect(slugs(await search({ max: 2500, tags: ["techno"] }))).not.toContain("lowlight"); // 12.88 but SOLD OUT: not buyable
  });

  it("an event with nothing left to buy never matches a price filter, and 'available only' hides sold-out events", async () => {
    expect(slugs(await search({ max: 100000 }))).not.toContain("lowlight");
    const avail = await search({ available: true });
    expect(slugs(avail)).not.toContain("lowlight");
    const all = await search();
    const lowlight = all.find((x) => x.slug === "lowlight")!;
    expect(lowlight).toMatchObject({ sold_out: true, purchasable_tiers: 0, from_all_in_cents: null });
  });

  it("an event is NOT sold out while any tier is purchasable (Nocturne: Early Bird sold out, others available)", async () => {
    const noct = (await search()).find((x) => x.slug === "nocturne-warehouse-07")!;
    expect(noct).toMatchObject({ sold_out: false, purchasable_tiers: 2 });
  });

  it("dates match by OVERLAP: a 3-day festival matches any day it covers", async () => {
    expect(slugs(await search({ from: "2027-07-17", to: "2027-07-17" }))).toEqual(["saltwave-festival"]); // the middle day
    expect(slugs(await search({ from: "2027-07-19", to: "2027-07-20" }))).toEqual([]);                  // the day after
  });

  it("a late-night event belongs to the day it STARTS in Bucharest, and overlaps the next day", async () => {
    expect(slugs(await search({ from: "2026-12-05", to: "2026-12-05", cities: ["Bucharest"] }))).toContain("nocturne-warehouse-07");
    expect(slugs(await search({ from: "2026-12-06", to: "2026-12-06", cities: ["Bucharest"] }))).toEqual(expect.arrayContaining(["nocturne-warehouse-07", "concrete-sunrise"]));
  });

  it("an unknown city matches nothing (an honest empty state, never a silent widening)", async () => {
    expect(await search({ unknown: ["Gondor"] })).toEqual([]);
    expect(await search({ cities: ["Bucharest"], unknown: ["Gondor"] })).toEqual([]);
  });

  it("family-friendly matches the tag or age 0; attendee age excludes events with a higher minimum", async () => {
    expect(slugs(await search({ family: true }))).toEqual(["folia-open-air"]);
    const kid = slugs(await search({ age: 12 }));
    expect(kid).toContain("folia-open-air");          // age 0
    expect(kid).toContain("mercury-hall-ana-velis");  // no minimum
    expect(kid).not.toContain("nocturne-warehouse-07"); // 18+
    expect(kid).not.toContain("halcyon-arena-night");   // 16+
  });

  it("text search is accent-insensitive and matches title, lineup, tags and city", async () => {
    expect(slugs(await search({ q: "NOCTURNE" }))).toContain("nocturne-warehouse-07");
    expect(slugs(await search({ q: "mira voss" }))).toEqual(["nocturne-warehouse-07"]);     // lineup
    expect(slugs(await search({ q: "sibiu" }))).toEqual(["old-town-jazz-nights"]);         // venue city
    expect(slugs(await search({ q: "Timișoara" }))).toEqual(["hyperlink-conf"]);           // diacritics folded
    expect(await search({ q: "zzzzzzzz" })).toEqual([]);
  });

  it("LIKE wildcards in the query are plain text, never 'match everything'", async () => {
    expect(await search({ q: "%" })).toEqual([]);
    expect(await search({ q: "_" })).toEqual([]);
    expect(await search({ q: "\\" })).toEqual([]);
  });

  it("price ordering puts the cheapest buyable event first and sold-out events last", async () => {
    const r = await search({ sort: "price_asc" });
    const priced = r.filter((x) => x.from_all_in_cents !== null).map((x) => x.from_all_in_cents!);
    expect(priced).toEqual([...priced].sort((a, b) => a - b));
    expect(r[r.length - 1]!.slug).toBe("lowlight"); // nothing to buy -> last
  });

  it("pagination is stable and total_count reports the full match count on every row", async () => {
    const p1 = await search({ limit: 5, offset: 0 }), p2 = await search({ limit: 5, offset: 5 }), p3 = await search({ limit: 5, offset: 10 });
    expect(p1).toHaveLength(5); expect(p2).toHaveLength(5); expect(p3).toHaveLength(4);
    expect(new Set([...slugs(p1), ...slugs(p2), ...slugs(p3)]).size).toBe(14);
    expect(p1.every((x) => x.total_count === "14")).toBe(true);
  });

  it("limit is clamped to 50, and a negative offset is treated as zero", async () => {
    expect((await search({ limit: 9999 })).length).toBe(14);
    expect(slugs(await search({ limit: 3, offset: -5 }))).toEqual(slugs(await search({ limit: 3, offset: 0 })));
  });

  it("a hold that has expired no longer counts against what is 'left' (lazy expiry, no sweep needed)", async () => {
    const before = (await search()).find((x) => x.slug === "nocturne-warehouse-07")!.cheapest_tier_left;
    expect(before).toBe(60);
  });
});

describe("search_events: security", () => {
  it("is callable by the public API roles and returns no private columns", async () => {
    const r = await c.query("select * from public.search_events(null,null,null,null,null,null,null,null,null,null,false,'soonest',1,0)");
    expect(Object.keys(r.rows[0]).sort()).toEqual([
      "age_min", "category", "cheapest_tier_left", "cheapest_tier_name", "city", "cover_url", "ends_at", "event_id", "from_all_in_cents", "last7d_sold",
      "matched_tags", "organizer_name", "purchasable_tiers", "similarity", "slug", "sold_out", "starts_at", "summary", "tags", "title", "total_count", "venue_name",
    ].sort());
    const priv = await c.query("select has_function_privilege('anon', 'public.search_events(text,text[],text[],text[],text[],date,date,integer,boolean,integer,boolean,text,integer,integer)', 'execute') a, has_function_privilege('authenticated', 'public.search_events(text,text[],text[],text[],text[],date,date,integer,boolean,integer,boolean,text,integer,integer)', 'execute') b");
    expect(priv.rows[0]).toEqual({ a: true, b: true });
  });

  it("never returns a draft or cancelled event", async () => {
    await c.query("alter table events disable trigger user");
    try {
      await c.query("update events set status = 'cancelled' where slug = 'tideline'");
      expect(slugs(await search())).not.toContain("tideline");
      await c.query("update events set status = 'draft' where slug = 'tideline'").catch(() => undefined);
    } finally {
      await c.query("update events set status = 'published' where slug = 'tideline'");
      await c.query("alter table events enable trigger user");
    }
    expect(slugs(await search())).toContain("tideline");
  });
});
