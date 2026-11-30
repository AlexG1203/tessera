import { formatDay } from "@/lib/domain/dates";
import { formatEuro } from "@/lib/domain/pricing";
import type { EventCardDTO } from "@/lib/db/events";
import type { ResolvedFilters } from "./types";

const CATEGORY: Record<string, string> = { festival: "Festival", concert: "Concert", club: "Club night", conference: "Conference", sports: "Sports", culture: "Culture" };
const cap = (s: string) => s.replace(/^./, (c) => c.toUpperCase());

/**
 * Why this event matched, built ONLY from the returned row and the filters that matched it (plan 33.7). Every piece of
 * text is a template filled with the row's own data, never anything the model wrote. At most four reasons.
 */
export function reasonsFor(e: EventCardDTO, f: ResolvedFilters, now: Date): string[] {
  const out: string[] = [];
  const hitTags = f.tags.filter((t) => e.tags.includes(t));
  if (hitTags.length) out.push(hitTags.map(cap).join(", "));
  if (f.cities.includes(e.city)) out.push(e.city);
  if (f.categories.includes(e.category)) out.push(CATEGORY[e.category] ?? cap(e.category));
  if (f.from) out.push(formatDay(e.startsAt, now));
  if (f.maxPriceCents !== null && e.fromAllInCents !== null) out.push(`From ${formatEuro(e.fromAllInCents)}, under your ${formatEuro(f.maxPriceCents)} limit`);
  else if (e.fromAllInCents !== null && !e.soldOut) out.push(`From ${formatEuro(e.fromAllInCents)}`);
  if (f.family) out.push("Family-friendly");
  if (e.soldOut) out.push("Sold out");
  else if (e.cheapestTierLeft !== null && e.cheapestTierName && e.cheapestTierLeft <= 100) out.push(`${e.cheapestTierLeft} ${e.cheapestTierName} tickets left`);
  if (e.last7dSold >= 20) out.push(`${e.last7dSold} tickets sold this week`);
  return out.slice(0, 4);
}
