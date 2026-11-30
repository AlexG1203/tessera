import { TZDate } from "@date-fns/tz";
import { nextSevenDays, thisWeekend, TZ, type DayRange } from "@/lib/domain/dates";
import type { DateKind, Season } from "./types";

/**
 * Symbolic dates to calendar ranges, in Europe/Bucharest, with the clock injected (plan 33.4). Pure: same input, same output.
 * Week convention (decision R-34): the week of reference is the ISO week (Mon to Sun) containing today + 1 day, so on a
 * Sunday "this week" already means the coming one, which is what a person means.
 */
const DAY = 86_400_000;
const pad = (n: number) => String(n).padStart(2, "0");
const fmt = (ms: number) => { const d = new Date(ms); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`; };
const utc = (y: number, m: number, d: number) => Date.UTC(y, m, d);

function todayLocal(now: Date): { y: number; m: number; d: number; ms: number } {
  const t = new TZDate(+now, TZ);
  return { y: t.getFullYear(), m: t.getMonth(), d: t.getDate(), ms: utc(t.getFullYear(), t.getMonth(), t.getDate()) };
}

function weekOfReferenceMonday(now: Date): number {
  const plusOne = todayLocal(now).ms + DAY;
  return plusOne - ((new Date(plusOne).getUTCDay() + 6) % 7) * DAY;
}

/** Seasons, meteorological-astronomical blend (decision in plan 33.4). Winter wraps the new year. */
const SEASON_BOUNDS: Record<Season, { from: [number, number]; to: [number, number] }> = {
  spring: { from: [2, 20], to: [5, 20] },   // 20 Mar to 20 Jun   (month is 0-based)
  summer: { from: [5, 21], to: [8, 22] },   // 21 Jun to 22 Sep
  autumn: { from: [8, 23], to: [11, 20] },  // 23 Sep to 20 Dec
  winter: { from: [11, 21], to: [2, 19] },  // 21 Dec to 19 Mar (next year)
};

function seasonRange(season: Season, year: number): DayRange {
  const b = SEASON_BOUNDS[season];
  const from = utc(year, b.from[0], b.from[1]);
  const toYear = season === "winter" ? year + 1 : year;
  return { from: fmt(from), to: fmt(utc(toYear, b.to[0], b.to[1])) };
}

export interface DateIntent {
  kind: DateKind;
  month?: number | null;       // 1 to 12
  season?: Season | null;
  year?: number | null;
  from?: string | null;
  to?: string | null;
}

export type DateResolution = { ok: true; range: DayRange | null; label: string | null } | { ok: false; reason: "invalid_range" | "too_long" | "missing" };

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const MON = MONTHS.map((m) => m.slice(0, 3));
const human = (s: string) => { const [y, m, d] = s.split("-").map(Number); return `${d} ${MON[m! - 1]} ${y}`; };
export const labelRange = (r: DayRange) => (r.from === r.to ? human(r.from) : `${human(r.from)} to ${human(r.to)}`);

export function resolveDate(intent: DateIntent, now: Date): DateResolution {
  const t = todayLocal(now);
  const today = fmt(t.ms);
  const done = (range: DayRange | null, label?: string): DateResolution => ({ ok: true, range, label: label ?? (range ? labelRange(range) : null) });

  switch (intent.kind) {
    case "none": return done(null);
    case "today": return done({ from: today, to: today }, "Today");
    case "tomorrow": { const d = fmt(t.ms + DAY); return done({ from: d, to: d }, "Tomorrow"); }
    case "this_weekend": return done(thisWeekend(now), "This weekend");
    case "next_weekend": {
      const mon = weekOfReferenceMonday(now) + 7 * DAY;
      return done({ from: fmt(mon + 4 * DAY), to: fmt(mon + 6 * DAY) }, "Next weekend");
    }
    case "this_week": {
      const mon = weekOfReferenceMonday(now);
      return done({ from: fmt(Math.max(mon, t.ms)), to: fmt(mon + 6 * DAY) }, "This week");
    }
    case "next_week": {
      const mon = weekOfReferenceMonday(now) + 7 * DAY;
      return done({ from: fmt(mon), to: fmt(mon + 6 * DAY) }, "Next week");
    }
    case "this_month": return done({ from: today, to: fmt(utc(t.y, t.m + 1, 0)) }, "This month");
    case "next_month": return done({ from: fmt(utc(t.y, t.m + 1, 1)), to: fmt(utc(t.y, t.m + 2, 0)) }, "Next month");
    case "month": {
      if (!intent.month) return { ok: false, reason: "missing" };
      const m0 = intent.month - 1;
      // with no year: the next occurrence of that month that has not already ended
      const year = intent.year ?? (utc(t.y, m0 + 1, 0) >= t.ms ? t.y : t.y + 1);
      const first = utc(year, m0, 1);
      const last = utc(year, m0 + 1, 0);
      // the month we are in starts today (nothing earlier can be attended); any other month is whole
      const from = !intent.year && t.ms > first && t.ms <= last ? t.ms : first;
      return done({ from: fmt(from), to: fmt(last) }, `${MONTHS[m0]} ${year}`);
    }
    case "season": {
      if (!intent.season) return { ok: false, reason: "missing" };
      // next occurrence not already finished; if today is inside the season, the range starts today
      const candidates = [t.y - 1, t.y, t.y + 1].map((y) => ({ y, r: seasonRange(intent.season!, y) }));
      const pick = intent.year
        ? { y: intent.year, r: seasonRange(intent.season, intent.year) }
        : candidates.find((c) => Date.parse(c.r.to) >= t.ms)!;
      const from = Date.parse(pick.r.from) < t.ms && !intent.year ? fmt(t.ms) : pick.r.from;
      return done({ from, to: pick.r.to }, `${intent.season[0]!.toUpperCase()}${intent.season.slice(1)} ${pick.y}`);
    }
    case "range": {
      if (!intent.from || !intent.to) return { ok: false, reason: "missing" };
      const a = Date.parse(intent.from), b = Date.parse(intent.to);
      if (Number.isNaN(a) || Number.isNaN(b) || b < a) return { ok: false, reason: "invalid_range" };
      if ((b - a) / DAY > 400) return { ok: false, reason: "too_long" };
      return done({ from: intent.from, to: intent.to });
    }
  }
}

export { nextSevenDays };
