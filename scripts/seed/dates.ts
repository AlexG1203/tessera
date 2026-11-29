import { TZDate } from "@date-fns/tz";

/**
 * Seed calendar. Every demo date is written once, for the REFERENCE week (Monday 30 Nov 2026, shift 0), as a local
 * Europe/Bucharest wall-clock string. When the seed runs in a later week, everything moves by whole weeks so weekdays
 * and the "this weekend" demo queries stay valid (decisions R-10, R-34). Times are built from LOCAL wall time, never by
 * adding milliseconds, so daylight-saving changes (28 March 2027) do not move an event by an hour.
 */
export const TZ = "Europe/Bucharest";
export const REFERENCE_MONDAY = "2026-11-30";

const DAY = 86_400_000;
const utcDay = (y: number, m: number, d: number) => Date.UTC(y, m - 1, d);

export function parseLocal(s: string): { y: number; mo: number; d: number; h: number; mi: number } {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?: (\d{2}):(\d{2}))?$/.exec(s);
  if (!m) throw new Error(`bad local date: ${s}`);
  return { y: +m[1]!, mo: +m[2]!, d: +m[3]!, h: +(m[4] ?? 0), mi: +(m[5] ?? 0) };
}

/** The local calendar date (Bucharest) of an instant, as numbers. */
function localDateOf(now: Date) {
  const t = new TZDate(now.getTime(), TZ);
  return { y: t.getFullYear(), mo: t.getMonth() + 1, d: t.getDate() };
}

/** Monday of the ISO week that contains (today + 1 day): Sunday already refers to the coming week (R-34). */
export function weekOfReferenceMonday(now: Date): number {
  const { y, mo, d } = localDateOf(now);
  const plusOne = utcDay(y, mo, d) + DAY;
  const wd = (new Date(plusOne).getUTCDay() + 6) % 7; // Monday = 0
  return plusOne - wd * DAY;
}

/** Whole weeks between the reference Monday and the week of reference for `now`. 0 for 29 Nov to 5 Dec 2026. */
export function computeShiftWeeks(now: Date): number {
  const ref = parseLocal(REFERENCE_MONDAY);
  return Math.round((weekOfReferenceMonday(now) - utcDay(ref.y, ref.mo, ref.d)) / (7 * DAY));
}

/** A reference-week local date/time, moved by `shiftWeeks`, as an exact instant. */
export function at(local: string, shiftWeeks = 0): Date {
  const p = parseLocal(local);
  const moved = new Date(utcDay(p.y, p.mo, p.d) + shiftWeeks * 7 * DAY);
  return new Date(new TZDate(moved.getUTCFullYear(), moved.getUTCMonth(), moved.getUTCDate(), p.h, p.mi, 0, TZ).getTime());
}

/** `local` minus N days (local calendar arithmetic), keeping the wall-clock time. */
export function minusDays(local: string, days: number): string {
  const p = parseLocal(local);
  const t = new Date(utcDay(p.y, p.mo, p.d) - days * DAY);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())} ${pad(p.h)}:${pad(p.mi)}`;
}

export function weekdayOf(local: string, shiftWeeks = 0): string {
  const p = parseLocal(local);
  const t = new Date(utcDay(p.y, p.mo, p.d) + shiftWeeks * 7 * DAY);
  return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][t.getUTCDay()]!;
}
