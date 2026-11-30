import { TZDate } from "@date-fns/tz";

/**
 * Display and range helpers. Everything is Europe/Bucharest (assumption AS-7): every demo city is in Romania, and the
 * blueprint's "this weekend" and weekday facts are local-calendar facts.
 */
export const TZ = "Europe/Bucharest";
const DAY = 86_400_000;

const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;
const pad = (n: number) => String(n).padStart(2, "0");
const local = (d: Date | string | number) => new TZDate(typeof d === "string" ? Date.parse(d) : +d, TZ);

/** "Sat 5 Dec" (adds the year when it is not the current local year). */
export function formatDay(d: Date | string, now: Date = new Date()): string {
  const t = local(d);
  const year = t.getFullYear() === local(now).getFullYear() ? "" : ` ${t.getFullYear()}`;
  return `${WD[t.getDay()]} ${t.getDate()} ${MON[t.getMonth()]}${year}`;
}

export function formatTime(d: Date | string): string {
  const t = local(d);
  return `${pad(t.getHours())}:${pad(t.getMinutes())}`;
}

/** "Sat 5 Dec · 22:00", or a range for multi-day events: "Fri 16 – Sun 18 Jul". */
export function formatEventWhen(start: Date | string, end: Date | string, now: Date = new Date()): string {
  const s = local(start), e = local(end);
  const sameDay = s.getFullYear() === e.getFullYear() && s.getMonth() === e.getMonth() && s.getDate() === e.getDate();
  // An event that runs past midnight into the early morning still "belongs" to the day it started.
  const overnight = !sameDay && e.getTime() - s.getTime() < 14 * 3_600_000 && e.getHours() < 12;
  if (sameDay || overnight) return `${formatDay(start, now)} · ${formatTime(start)}`;
  const sameMonth = s.getFullYear() === e.getFullYear() && s.getMonth() === e.getMonth();
  const year = s.getFullYear() === local(now).getFullYear() ? "" : ` ${s.getFullYear()}`;
  return sameMonth
    ? `${WD[s.getDay()]} ${s.getDate()} – ${WD[e.getDay()]} ${e.getDate()} ${MON[s.getMonth()]}${year}`
    : `${formatDay(start, now)} – ${formatDay(end, now)}`;
}

export interface DayRange { from: string; to: string }
const iso = (t: Date) => `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
const localDay = (now: Date) => { const t = local(now); return Date.UTC(t.getFullYear(), t.getMonth(), t.getDate()); };

/** Monday of the ISO week containing (today + 1 day): a Sunday already refers to the coming week (decision R-34). */
function weekOfReferenceMonday(now: Date): number {
  const plusOne = localDay(now) + DAY;
  return plusOne - ((new Date(plusOne).getUTCDay() + 6) % 7) * DAY;
}

/** Fri to Sun of the week of reference, never starting before today. */
export function thisWeekend(now: Date): DayRange {
  const mon = weekOfReferenceMonday(now);
  const today = localDay(now);
  return { from: iso(new Date(Math.max(mon + 4 * DAY, today))), to: iso(new Date(mon + 6 * DAY)) };
}

export function nextSevenDays(now: Date): DayRange {
  const t = localDay(now);
  return { from: iso(new Date(t)), to: iso(new Date(t + 6 * DAY)) };
}

export function today(now: Date): DayRange {
  const d = iso(new Date(localDay(now)));
  return { from: d, to: d };
}

export function thisMonth(now: Date): DayRange {
  const t = local(now);
  return { from: iso(new Date(Date.UTC(t.getFullYear(), t.getMonth(), t.getDate()))), to: iso(new Date(Date.UTC(t.getFullYear(), t.getMonth() + 1, 0))) };
}

export type DatePreset = "any" | "today" | "weekend" | "week" | "month" | "custom";
export function presetRange(preset: DatePreset, now: Date): DayRange | null {
  switch (preset) {
    case "today": return today(now);
    case "weekend": return thisWeekend(now);
    case "week": return nextSevenDays(now);
    case "month": return thisMonth(now);
    default: return null;
  }
}

/** Which preset (if any) the current from/to correspond to, so the UI can highlight it. */
export function detectPreset(from: string | undefined, to: string | undefined, now: Date): DatePreset {
  if (!from && !to) return "any";
  for (const p of ["today", "weekend", "week", "month"] as const) {
    const r = presetRange(p, now)!;
    if (r.from === from && r.to === to) return p;
  }
  return "custom";
}

export function formatRange(from?: string, to?: string): string {
  const f = (s: string) => { const [y, m, d] = s.split("-").map(Number); return `${d} ${MON[m! - 1]}${y !== new Date().getFullYear() ? ` ${y}` : ""}`; };
  if (from && to) return from === to ? f(from) : `${f(from)} – ${f(to)}`;
  return from ? `From ${f(from)}` : to ? `Until ${f(to)}` : "Any time";
}
