import { mulberry32, randInt, shuffle, weighted, type Rng } from "./prng";
import { EVENTS, type EventSeed } from "./world";

/**
 * The sales plan: PURE, no database. It decides which orders exist (event, tier, quantity, moment), so the totals hit the
 * blueprint exactly. A separate writer replays the plan through the real SQL functions.
 */
export interface PlannedOrder {
  eventKey: string;
  tierName: string;
  quantity: number;
  at: Date;
  /** index of the synthetic buyer, or a named demo buyer */
  buyer: { kind: "synthetic"; index: number } | { kind: "demo"; key: "maya" | "luca" | "radu" };
  /** this order is the one that is refunded later */
  refund?: boolean;
  /** the order's tickets are used at the door (completed events) */
  attended?: boolean;
}

/** Tickets sold in the 7 days before the reference date, from the blueprint (section 12). These drive Ask ranking. */
export const LAST_7_DAYS: Record<string, number> = { nocturne: 120, concrete: 25, stageleft: 14, jazz: 6, founders: 10, hyperlink: 4 };
export const SYNTHETIC_ATTENDEES = 150;
const SIZE_WEIGHTS = [[1, 30], [2, 40], [3, 15], [4, 15]] as const;

export interface PlanInput {
  /** reference "now" (the demo moment) */
  now: Date;
  salesStart: (e: EventSeed) => Date;
  salesEnd: (e: EventSeed) => Date;
  seed?: number;
}

/** Split `total` tickets into order sizes drawn from the weights; the last order absorbs the remainder exactly. */
export function splitIntoOrders(r: Rng, total: number, maxPerOrder: number): number[] {
  const sizes: number[] = [];
  let left = total;
  while (left > 0) {
    const want = weighted(r, SIZE_WEIGHTS.map(([n, w]) => [n, w] as const));
    const n = Math.min(want, maxPerOrder, left);
    sizes.push(n);
    left -= n;
  }
  return sizes;
}

/**
 * Timestamps for `count` orders between `from` and `to` with a velocity curve: an early spike (first 3 days heavier),
 * a steady middle, and a last-week lift. Inverse-CDF sampling over daily weights.
 */
export function velocityTimes(r: Rng, count: number, from: Date, to: Date): Date[] {
  const span = to.getTime() - from.getTime();
  if (count === 0 || span <= 0) return Array.from({ length: count }, () => new Date(from));
  const DAY = 86_400_000;
  const days = Math.max(1, Math.ceil(span / DAY));
  const weights = Array.from({ length: days }, (_, d) => (d < 3 ? 4 : 1) * (d >= days - 7 ? 1.8 : 1));
  const total = weights.reduce((a, b) => a + b, 0);
  return Array.from({ length: count }, () => {
    let x = r() * total;
    let d = 0;
    while (d < days - 1 && x >= weights[d]!) x -= weights[d++]!;
    const t = from.getTime() + d * DAY + r() * Math.min(DAY, span - d * DAY);
    return new Date(Math.min(t, to.getTime() - 1000));
  }).sort((a, b) => a.getTime() - b.getTime());
}

export function planSales(input: PlanInput): PlannedOrder[] {
  const r = mulberry32(input.seed ?? 20261130);
  const orders: PlannedOrder[] = [];
  const DAY = 86_400_000;
  const buyer = () => ({ kind: "synthetic" as const, index: randInt(r, 1, SYNTHETIC_ATTENDEES) });

  for (const e of EVENTS) {
    const start = input.salesStart(e);
    const end = new Date(Math.min(input.salesEnd(e).getTime(), input.now.getTime() - 3_600_000));
    // The window in which "last 7 days" tickets are placed: [now - 5 days, now - 1 hour], so they stay inside a rolling
    // 7-day window for about 48 hours after a reset (decision R-10).
    const recentFrom = new Date(input.now.getTime() - 5 * DAY);
    const recentTo = new Date(input.now.getTime() - 3_600_000);
    const completed = e.status === "completed";
    // Completed events sold up to the moment they ran; their "recent" quota is zero.
    const recentQuota = completed ? 0 : (LAST_7_DAYS[e.key] ?? 0);

    // Demo-fixed tickets come out of the General Admission total of Nocturne.
    const fixed: Array<{ key: "maya" | "luca" | "radu"; qty: number }> = e.key === "nocturne" ? [{ key: "maya", qty: 1 }, { key: "luca", qty: 1 }, { key: "radu", qty: 1 }] : [];

    for (const t of e.tiers) {
      const isGA = e.key === "nocturne" && t.name === "General Admission";
      const remaining = t.sold - (isGA ? fixed.reduce((n, f) => n + f.qty, 0) : 0);
      if (remaining < 0) throw new Error(`${e.key}/${t.name}: demo tickets exceed the sold total`);

      // How many of this tier's tickets belong to the last-7-days quota (spread proportionally, only on tiers with sales).
      const eventSold = e.tiers.reduce((n, x) => n + x.sold, 0);
      const tierRecent = eventSold === 0 || recentQuota === 0 ? 0 : Math.min(remaining, Math.round((recentQuota * t.sold) / eventSold));
      // Rounding can leave the event off by a few tickets; the LAST tier with sales absorbs the difference.
      const lastTierWithSales = [...e.tiers].reverse().find((x) => x.sold > 0);
      let recent = tierRecent;
      if (recentQuota > 0 && lastTierWithSales?.name === t.name) {
        const others = e.tiers.filter((x) => x.name !== t.name).reduce((n, x) => n + (eventSold === 0 ? 0 : Math.min(x.sold, Math.round((recentQuota * x.sold) / eventSold))), 0);
        recent = Math.min(remaining, recentQuota - others);
      }
      const older = remaining - recent;

      const place = (count: number, from: Date, to: Date) => {
        if (count <= 0) return;
        const sizes = splitIntoOrders(r, count, e.maxPerOrder);
        const times = velocityTimes(r, sizes.length, from, to);
        sizes.forEach((q, i) => orders.push({ eventKey: e.key, tierName: t.name, quantity: q, at: times[i]!, buyer: buyer() }));
      };
      // Older sales: from the start of sales up to the beginning of the recent window (or the end for completed events).
      // Older sales stop 7 days before now, so NONE of them can fall inside the rolling 7-day window.
      const olderTo = completed ? end : new Date(Math.min(input.now.getTime() - 7 * DAY - 1000, end.getTime()));
      place(older, start, olderTo);
      place(recent, new Date(Math.max(recentFrom.getTime(), start.getTime())), recentTo);
    }

    // The demo-fixed Nocturne tickets: placed a few days back so they are normal history, not "last minute".
    for (const f of fixed) {
      orders.push({ eventKey: e.key, tierName: "General Admission", quantity: f.qty, at: new Date(input.now.getTime() - (f.key === "maya" ? 9 : f.key === "luca" ? 8 : 12) * DAY),
        buyer: { kind: "demo", key: f.key }, refund: f.key === "radu" });
    }
  }
  return shuffleStable(orders, r);
}

/** Sort by time (the writer must replay chronologically); ties broken deterministically. */
function shuffleStable(orders: PlannedOrder[], r: Rng): PlannedOrder[] {
  void shuffle;
  void r;
  return orders.sort((a, b) => a.at.getTime() - b.at.getTime() || a.eventKey.localeCompare(b.eventKey) || a.tierName.localeCompare(b.tierName));
}

/** Aggregates used by the tests and by the seed assertions. */
export function summarize(orders: PlannedOrder[]) {
  const byTier = new Map<string, number>();
  const recent = new Map<string, number>();
  return { byTier, recent, orders: orders.length, tickets: orders.reduce((n, o) => n + o.quantity, 0) };
}
