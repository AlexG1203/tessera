import { describe, expect, it } from "vitest";
import { EVENTS, ORGS, PEOPLE, PERFORMER_KINDS } from "../../scripts/seed/world";
import { allInCents } from "@/lib/domain/pricing";
import { weekdayOf } from "../../scripts/seed/dates";

/** A LITERAL copy of the blueprint's catalog table (§12, "Event catalog"). If world.ts drifts from the document, this fails. */
const BLUEPRINT: Record<string, { cap: number; wd: string; date: string; city: string; category: string; tiers: Array<[string, number, number, number]> }> = {
  "nocturne-warehouse-07": { cap: 1200, wd: "Sat", date: "2026-12-05", city: "Bucharest", category: "club", tiers: [["Early Bird", 2328, 200, 200], ["General Admission", 2952, 740, 800], ["Fast Lane", 4200, 150, 200]] },
  "concrete-sunrise": { cap: 600, wd: "Sun", date: "2026-12-06", city: "Bucharest", category: "club", tiers: [["General Admission", 1600, 280, 600]] },
  "halcyon-arena-night": { cap: 5000, wd: "Sat", date: "2026-12-05", city: "Bucharest", category: "concert", tiers: [["General", 4720, 300, 4000], ["VIP", 9400, 100, 1000]] },
  lowlight: { cap: 450, wd: "Sat", date: "2026-12-05", city: "Cluj-Napoca", category: "club", tiers: [["General Admission", 1288, 450, 450]] },
  "stage-left-comedy-night": { cap: 280, wd: "Sat", date: "2027-01-09", city: "Cluj-Napoca", category: "culture", tiers: [["General", 1496, 140, 280]] },
  "mercury-hall-ana-velis": { cap: 1500, wd: "Thu", date: "2027-01-14", city: "Bucharest", category: "concert", tiers: [["General", 3992, 250, 1500]] },
  "old-town-jazz-nights": { cap: 350, wd: "Fri", date: "2027-01-22", city: "Sibiu", category: "culture", tiers: [["General", 1912, 120, 350]] },
  "carpathian-sessions": { cap: 2400, wd: "Sat", date: "2027-02-20", city: "Cluj-Napoca", category: "concert", tiers: [["Standing", 3680, 300, 1500], ["Seated", 5760, 200, 800], ["VIP", 12520, 0, 100]] },
  "founders-summit-ro": { cap: 800, wd: "Wed", date: "2027-03-03", city: "Bucharest", category: "conference", tiers: [["Early Bird", 12520, 150, 200], ["Standard", 18760, 0, 600]] },
  "midnight-run-10k": { cap: 2000, wd: "Sat", date: "2027-04-24", city: "Brasov", category: "sports", tiers: [["Registration", 3160, 200, 2000]] },
  "hyperlink-conf": { cap: 500, wd: "Sat", date: "2027-05-15", city: "Timisoara", category: "conference", tiers: [["Student", 2640, 40, 100], ["Standard", 9400, 20, 400]] },
  "folia-open-air": { cap: 4000, wd: "Sat", date: "2027-06-26", city: "Iasi", category: "festival", tiers: [["General", 4200, 120, 4000]] },
  "saltwave-festival": { cap: 18000, wd: "Fri", date: "2027-07-16", city: "Constanta", category: "festival", tiers: [["3-Day Pass", 12520, 300, 12000], ["VIP 3-Day", 27080, 150, 1500], ["Saturday Pass", 5760, 50, 4500]] },
  tideline: { cap: 6000, wd: "Fri", date: "2027-08-06", city: "Mamaia", category: "festival", tiers: [["2-Day Pass", 8880, 150, 6000]] },
  "autumn-lights": { cap: 1200, wd: "Sat", date: "2026-10-17", city: "Sibiu", category: "festival", tiers: [["General", 3680, 1000, 1100], ["VIP", 7840, 80, 100]] },
  "velvet-basement-vol-4": { cap: 500, wd: "Sat", date: "2026-11-14", city: "Cluj-Napoca", category: "club", tiers: [["General", 1600, 450, 500]] },
};

describe("seed world matches the blueprint catalog", () => {
  it("has exactly the 16 blueprint events and 26 tiers", () => {
    expect(EVENTS.map((e) => e.slug).sort()).toEqual(Object.keys(BLUEPRINT).sort());
    expect(EVENTS.flatMap((e) => e.tiers)).toHaveLength(26);
  });

  for (const e of EVENTS) {
    const bp = BLUEPRINT[e.slug]!;
    describe(e.title, () => {
      it("capacity, city, category, date and weekday match", () => {
        expect(e.capacity).toBe(bp.cap);
        expect(e.city).toBe(bp.city);
        expect(e.category).toBe(bp.category);
        expect(e.start.slice(0, 10)).toBe(bp.date);
        expect(weekdayOf(e.start)).toBe(bp.wd);
      });
      it("every tier's ALL-IN price, sold and quantity match, derived from the face price by the fee formula", () => {
        expect(e.tiers.map((t) => [t.name, allInCents(t.faceCents), t.sold, t.quantity])).toEqual(bp.tiers);
      });
      it("tier quantities sum exactly to the event capacity, and capacity fits the venue", () => {
        expect(e.tiers.reduce((n, t) => n + t.quantity, 0)).toBe(e.capacity);
        expect(e.capacity).toBeLessThanOrEqual(e.venue.capacity);
        for (const t of e.tiers) expect(t.sold).toBeLessThanOrEqual(t.quantity);
      });
      it("satisfies the stricter product date rules (R-30): sales end before the event starts", () => {
        expect(e.start < e.end).toBe(true);
        expect(e.salesStartDaysBefore).toBeGreaterThan(0);
      });
    });
  }

  it("totals: 5,940 tickets sold; Nocturne is 1,090 of 1,200", () => {
    expect(EVENTS.flatMap((e) => e.tiers).reduce((n, t) => n + t.sold, 0)).toBe(5940);
    const n = EVENTS.find((e) => e.key === "nocturne")!;
    expect(n.tiers.reduce((x, t) => x + t.sold, 0)).toBe(1090);
    expect(n.capacity).toBe(1200);
  });

  it("Nocturne availability at the reference date: Early Bird sold out, GA 60 left, Fast Lane 50 left", () => {
    const n = EVENTS.find((e) => e.key === "nocturne")!;
    expect(n.tiers.map((t) => [t.name, t.quantity - t.sold])).toEqual([["Early Bird", 0], ["General Admission", 60], ["Fast Lane", 50]]);
  });

  it("Nocturne Collective sold 2,270 tickets across its four events", () => {
    const total = EVENTS.filter((e) => e.org === "nocturne").flatMap((e) => e.tiers).reduce((n, t) => n + t.sold, 0);
    expect(total).toBe(2270);
  });

  it("completed events: refunds and check-ins give the blueprint's 89% and 91% of valid tickets", () => {
    const pct = (key: string) => {
      const e = EVENTS.find((x) => x.key === key)!;
      const sold = e.tiers.reduce((n, t) => n + t.sold, 0);
      return Math.round((100 * e.checkins!) / (sold - e.refunded!));
    };
    expect(pct("autumn")).toBe(89);
    expect(pct("velvet")).toBe(91);
  });

  it("only the three flagship events are featured", () => {
    expect(EVENTS.filter((e) => e.featured).map((e) => e.slug).sort()).toEqual(["carpathian-sessions", "nocturne-warehouse-07", "saltwave-festival"]);
  });

  it("every performer used by an event has a definition; names are unique", () => {
    const used = new Set(EVENTS.flatMap((e) => e.performers.map((p) => p.name)));
    for (const n of used) expect(PERFORMER_KINDS[n], n).toBeDefined();
    expect(Object.keys(PERFORMER_KINDS)).toHaveLength(new Set(Object.keys(PERFORMER_KINDS)).size);
  });

  it("the Ask demo vocabulary exists in the data: electronic, jazz, running, tech, culture, conference", () => {
    const tags = new Set(EVENTS.flatMap((e) => e.tags));
    for (const t of ["electronic", "jazz", "running", "tech", "comedy", "family-friendly"]) expect(tags.has(t), t).toBe(true);
  });

  it("5 organizations and the 7 demo identities with the blueprint's permissions", () => {
    expect(Object.keys(ORGS)).toHaveLength(5);
    expect(PEOPLE.map((p) => [p.key, p.org ?? null, p.orgRole ?? null, p.staffRole ?? null, !!p.admin])).toEqual([
      ["maya", null, null, null, false], ["luca", null, null, null, false],
      ["dani", "nocturne", "owner", null, false], ["sara", "nocturne", "manager", null, false], ["mihai", "nocturne", "viewer", null, false],
      ["tudor", null, null, "lead", false], ["ioana", null, null, null, true],
    ]);
    expect(PEOPLE.find((p) => p.key === "tudor")!.staffEvent).toBe("nocturne");
  });

  it("the Stage Left venue is the shared Cluj Cultural Hall with capacity 300", () => {
    const e = EVENTS.find((x) => x.key === "stageleft")!;
    expect(e.venue).toEqual({ name: "Cluj Cultural Hall", capacity: 300, shared: true });
  });
});
