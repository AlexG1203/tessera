/**
 * The publish checklist: every reason an event cannot go live, with the wizard step that fixes it (plan 36.4).
 * This is a 1:1 mirror of the SQL function `_publish_blockers`; a parity test runs both over many random drafts and demands
 * the same list. Pure: the clock is passed in. The wizard uses it for instant feedback; the database still decides.
 */
export interface DraftTier { priceCents: number; quantityTotal: number; isActive: boolean; saleStartAt: string | null; saleEndAt: string | null }
export interface Draft {
  title: string | null;
  summary: string | null;
  category: string | null;
  description: string | null;
  venueId: string | null;
  venueCapacity: number | null;
  startsAt: string | null;
  endsAt: string | null;
  doorsAt: string | null;
  salesStartAt: string | null;
  salesEndAt: string | null;
  capacity: number | null;
  tiers: DraftTier[];
}

export interface Blocker { code: string; message: string; field: string; step: number }

const t = (s: string | null) => (s === null ? null : Date.parse(s));
const blank = (s: string | null) => s === null || s.trim().length === 0;

export function publishBlockers(d: Draft, now: Date): Blocker[] {
  const out: Blocker[] = [];
  const add = (code: string, message: string, field: string, step: number) => out.push({ code, message, field, step });

  // step 1: basics
  const title = d.title === null ? null : d.title.trim();
  if (title === null || title.length < 3 || title.length > 120) add("title_invalid", "Give the event a title of 3 to 120 characters.", "title", 1);
  else if (title === "Untitled event") add("title_placeholder", "Give the event a title.", "title", 1);
  if (blank(d.summary)) add("summary_missing", "Add a one-line summary.", "summary", 1);
  if (d.category === null) add("category_missing", "Choose a category.", "category", 1);
  // step 2: story
  if (blank(d.description)) add("description_missing", "Add a description.", "description", 2);
  // step 3: venue
  if (d.venueId === null) add("venue_missing", "Choose a venue.", "venue_id", 3);
  // step 4: schedule
  const starts = t(d.startsAt), ends = t(d.endsAt), doors = t(d.doorsAt), salesStart = t(d.salesStartAt), salesEnd = t(d.salesEndAt);
  if (starts === null || ends === null) add("dates_missing", "Set when the event starts and ends.", "starts_at", 4);
  else {
    if (ends <= starts || (doors !== null && doors > starts)) add("dates_invalid", "The event must end after it starts, and doors must open before it starts.", "ends_at", 4);
    if (starts <= now.getTime()) add("starts_in_past", "The event must start in the future.", "starts_at", 4);
    if (salesStart !== null && salesEnd !== null && salesStart >= salesEnd) add("sales_window_invalid", "Ticket sales must open before they close.", "sales_start_at", 4);
    if (salesEnd !== null && salesEnd > starts) add("sales_end_after_start", "Ticket sales must end before the event starts.", "sales_end_at", 4);
  }
  // step 5: tickets
  if (d.capacity === null || d.capacity <= 0) add("capacity_missing", "Set the event capacity.", "capacity", 5);
  else if (d.venueId !== null && d.venueCapacity !== null && d.capacity > d.venueCapacity) {
    add("capacity_exceeds_venue", `Event capacity ${d.capacity} exceeds venue capacity ${d.venueCapacity}.`, "capacity", 5);
  }

  const active = d.tiers.filter((x) => x.isActive);
  if (active.length === 0) add("no_active_tiers", "Add at least one ticket type.", "tiers", 5);
  else {
    if (active.some((x) => x.priceCents <= 0)) add("tier_price_invalid", "Every ticket type needs a price above zero.", "tiers", 5);
    if (active.some((x) => x.quantityTotal <= 0)) add("tier_quantity_invalid", "Every ticket type needs a quantity above zero.", "tiers", 5);
    const INF = 2_147_483_647;
    const evCap = d.capacity ?? INF, venCap = d.venueId !== null && d.venueCapacity !== null ? d.venueCapacity : INF;
    const limit = Math.min(evCap, venCap);
    const sum = active.reduce((n, x) => n + x.quantityTotal, 0);
    if (sum > limit) add("tiers_exceed_capacity", `Tiers total ${sum}; ${venCap <= evCap ? "venue" : "event"} capacity is ${limit}.`, "tiers", 5);
    const outside = active.some((x) => {
      const a = t(x.saleStartAt), b = t(x.saleEndAt);
      return (a !== null && salesStart !== null && a < salesStart) || (b !== null && salesEnd !== null && b > salesEnd) || (b !== null && starts !== null && b > starts);
    });
    if (outside) add("tier_window_invalid", "A ticket type is on sale outside the event's sales window.", "tiers", 5);
  }
  return out;
}

/** Things worth doing that do not block publishing (the cover has a deterministic fallback). */
export function recommendations(d: Draft & { coverUrl: string | null; performers: number }): string[] {
  const r: string[] = [];
  if (!d.coverUrl) r.push("Add a cover image. Without one we draw a cover from your title.");
  if (d.performers === 0) r.push("Add a lineup so people know who is playing.");
  return r;
}
