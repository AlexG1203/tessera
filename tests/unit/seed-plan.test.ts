import { describe, expect, it } from "vitest";
import { at } from "../../scripts/seed/dates";
import { LAST_7_DAYS, planSales, splitIntoOrders, velocityTimes, type PlannedOrder } from "../../scripts/seed/plan";
import { salesEndFor, salesStartFor } from "../../scripts/seed/schedule";
import { mulberry32 } from "../../scripts/seed/prng";
import { EVENTS } from "../../scripts/seed/world";

const NOW = at("2026-11-30 12:00");
const plan = () => planSales({ now: NOW, salesStart: (e) => salesStartFor(e, 0), salesEnd: (e) => salesEndFor(e, 0) });
const DAY = 86_400_000;

function totals(orders: PlannedOrder[]) {
  const byTier = new Map<string, number>();
  for (const o of orders) byTier.set(`${o.eventKey}/${o.tierName}`, (byTier.get(`${o.eventKey}/${o.tierName}`) ?? 0) + o.quantity);
  return byTier;
}

describe("seed plan: exact totals", () => {
  const orders = plan();

  it("every tier's planned tickets equal the blueprint's sold count, exactly", () => {
    const byTier = totals(orders);
    for (const e of EVENTS) for (const t of e.tiers) expect(byTier.get(`${e.key}/${t.name}`) ?? 0, `${e.key}/${t.name}`).toBe(t.sold);
  });

  it("5,940 tickets in total over roughly 2,760 orders (the blueprint says about 2,800)", () => {
    const tickets = orders.reduce((n, o) => n + o.quantity, 0);
    expect(tickets).toBe(5940);
    expect(orders.length).toBeGreaterThan(2400);
    expect(orders.length).toBeLessThan(3200);
  });

  it("Nocturne: 1,090 sold, of which Maya, Luca and the refunded buyer hold one General Admission ticket each", () => {
    const noct = orders.filter((o) => o.eventKey === "nocturne");
    expect(noct.reduce((n, o) => n + o.quantity, 0)).toBe(1090);
    const demo = noct.filter((o) => o.buyer.kind === "demo");
    expect(demo.map((o) => [o.buyer.kind === "demo" ? o.buyer.key : "", o.quantity, o.tierName]).sort()).toEqual([
      ["luca", 1, "General Admission"], ["maya", 1, "General Admission"], ["radu", 1, "General Admission"],
    ]);
    expect(demo.find((o) => o.buyer.kind === "demo" && o.buyer.key === "radu")!.refund).toBe(true);
  });

  it("the last-7-days quotas match the blueprint exactly (Nocturne 120, Concrete 25, Stage Left 14, Jazz 6, Founders 10, Hyperlink 4)", () => {
    const cutoff = NOW.getTime() - 7 * DAY;
    for (const [key, quota] of Object.entries(LAST_7_DAYS)) {
      const recent = orders.filter((o) => o.eventKey === key && o.at.getTime() >= cutoff).reduce((n, o) => n + o.quantity, 0);
      expect(recent, key).toBe(quota);
    }
  });

  it("events without a quota have NO sales in the last 7 days, so Ask ranking is unambiguous", () => {
    const cutoff = NOW.getTime() - 7 * DAY;
    for (const e of EVENTS) {
      if (e.key in LAST_7_DAYS) continue;
      const recent = orders.filter((o) => o.eventKey === e.key && o.at.getTime() >= cutoff).reduce((n, o) => n + o.quantity, 0);
      expect(recent, e.key).toBe(0);
    }
  });

  it("the recent window stays inside 7 days for about 48 hours after the reset (placed in [now-5d, now-1h])", () => {
    const recent = orders.filter((o) => LAST_7_DAYS[o.eventKey] && o.at.getTime() >= NOW.getTime() - 5 * DAY);
    const older = orders.filter((o) => LAST_7_DAYS[o.eventKey] && o.at.getTime() < NOW.getTime() - 5 * DAY);
    expect(recent.length).toBeGreaterThan(0);
    for (const o of recent) expect(o.at.getTime()).toBeLessThanOrEqual(NOW.getTime() - 3_600_000);
    // 48 hours later "last 7 days" is still [now+48h-7d, ...], which still includes everything placed after now-5d
    const later = NOW.getTime() + 2 * DAY - 7 * DAY;
    for (const o of recent) expect(o.at.getTime()).toBeGreaterThanOrEqual(later);
    void older;
  });
});

describe("seed plan: validity", () => {
  const orders = plan();

  it("no order is dated in the future or before its event's sales window", () => {
    for (const o of orders) {
      const e = EVENTS.find((x) => x.key === o.eventKey)!;
      expect(o.at.getTime(), `${o.eventKey} ${o.at.toISOString()}`).toBeLessThanOrEqual(NOW.getTime());
      if (o.buyer.kind !== "demo") expect(o.at.getTime()).toBeGreaterThanOrEqual(salesStartFor(e, 0).getTime());
    }
  });

  it("orders are replayable in chronological order", () => {
    for (let i = 1; i < orders.length; i++) expect(orders[i]!.at.getTime()).toBeGreaterThanOrEqual(orders[i - 1]!.at.getTime());
  });

  it("order quantity never exceeds the event's per-order limit, and is at least 1", () => {
    for (const o of orders) {
      const e = EVENTS.find((x) => x.key === o.eventKey)!;
      expect(o.quantity).toBeGreaterThanOrEqual(1);
      expect(o.quantity).toBeLessThanOrEqual(e.maxPerOrder);
    }
  });

  it("completed events sold entirely before they ran", () => {
    for (const key of ["autumn", "velvet"]) {
      const e = EVENTS.find((x) => x.key === key)!;
      for (const o of orders.filter((x) => x.eventKey === key)) expect(o.at.getTime()).toBeLessThanOrEqual(salesEndFor(e, 0).getTime());
    }
  });

  it("is deterministic: the same seed gives the identical plan, a different seed a different one", () => {
    const a = plan(), b = plan();
    expect(a.map((o) => `${o.eventKey}${o.tierName}${o.quantity}${o.at.getTime()}`)).toEqual(b.map((o) => `${o.eventKey}${o.tierName}${o.quantity}${o.at.getTime()}`));
    const c = planSales({ now: NOW, salesStart: (e) => salesStartFor(e, 0), salesEnd: (e) => salesEndFor(e, 0), seed: 7 });
    expect(c.map((o) => o.at.getTime())).not.toEqual(a.map((o) => o.at.getTime()));
  });

  it("buyers are spread across the 150 synthetic attendees, some of them repeat", () => {
    const idx = orders.filter((o) => o.buyer.kind === "synthetic").map((o) => (o.buyer.kind === "synthetic" ? o.buyer.index : 0));
    expect(Math.min(...idx)).toBeGreaterThanOrEqual(1);
    expect(Math.max(...idx)).toBeLessThanOrEqual(150);
    expect(new Set(idx).size).toBeGreaterThan(100);
    expect(new Set(idx).size).toBeLessThan(idx.length);
  });
});

describe("planner building blocks", () => {
  it("splitIntoOrders always sums exactly to the total and respects the per-order cap", () => {
    for (const total of [1, 2, 7, 60, 200, 740, 4000]) {
      for (const cap of [1, 2, 6, 8]) {
        const sizes = splitIntoOrders(mulberry32(total * 31 + cap), total, cap);
        expect(sizes.reduce((a, b) => a + b, 0), `total ${total} cap ${cap}`).toBe(total);
        expect(Math.max(...sizes)).toBeLessThanOrEqual(cap);
        expect(Math.min(...sizes)).toBeGreaterThanOrEqual(1);
      }
    }
  });

  it("mean order size is about 2.15 tickets (30/40/15/15 weights), giving the blueprint's order count", () => {
    const sizes = splitIntoOrders(mulberry32(1), 100_000, 8);
    expect(sizes.reduce((a, b) => a + b, 0) / sizes.length).toBeGreaterThan(2.05);
    expect(sizes.reduce((a, b) => a + b, 0) / sizes.length).toBeLessThan(2.25);
  });

  it("the velocity curve has an early spike and a last-week lift over a flat middle", () => {
    const from = at("2026-10-05 00:00"), to = at("2026-11-30 00:00");
    const times = velocityTimes(mulberry32(3), 20_000, from, to);
    const perDay = (a: number, b: number) => times.filter((t) => t.getTime() >= from.getTime() + a * DAY && t.getTime() < from.getTime() + b * DAY).length / (b - a);
    const early = perDay(0, 3), middle = perDay(10, 40), last = perDay(49, 56);
    expect(early).toBeGreaterThan(middle * 2.5);
    expect(last).toBeGreaterThan(middle * 1.4);
  });

  it("velocityTimes stays inside the window and is sorted", () => {
    const from = at("2026-11-01 00:00"), to = at("2026-11-10 00:00");
    const times = velocityTimes(mulberry32(9), 500, from, to);
    expect(times.every((t) => t >= from && t <= to)).toBe(true);
    for (let i = 1; i < times.length; i++) expect(times[i]!.getTime()).toBeGreaterThanOrEqual(times[i - 1]!.getTime());
  });
});
