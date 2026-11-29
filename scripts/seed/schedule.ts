import { at, minusDays, REFERENCE_MONDAY } from "./dates";
import type { EventSeed } from "./world";

/**
 * Sales windows. Published events have been on sale for the 8 weeks before the reference Monday (blueprint section 12:
 * "historic orders over the 8 weeks before the reference date"), so their history fits inside the window. Completed
 * events sold before their own date. Sales always end one hour before the start (decision R-30).
 */
export const SALES_WEEKS_BEFORE_REFERENCE = 8;

export function salesStartFor(e: EventSeed, shiftWeeks: number): Date {
  if (e.status === "published") return at(minusDays(`${REFERENCE_MONDAY} 00:00`, SALES_WEEKS_BEFORE_REFERENCE * 7), shiftWeeks);
  return at(minusDays(`${e.start.slice(0, 10)} 00:00`, e.salesStartDaysBefore), shiftWeeks);
}

export function salesEndFor(e: EventSeed, shiftWeeks: number): Date {
  return new Date(at(e.start, shiftWeeks).getTime() - 3_600_000);
}
