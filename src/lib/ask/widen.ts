import type { ResolvedFilters } from "./types";

/**
 * Widening for an empty result (plan 33.9). Candidates are tried IN THIS ORDER and the first one that returns at least one
 * event is offered, as a sentence and a button. Tags and category are never widened before city, dates and price, so
 * "jazz in Constanta" can offer Sibiu's jazz but never an unrelated festival that happens to be in Constanta.
 */
export const NEARBY_CITIES: Record<string, string[]> = { Constanta: ["Mamaia"], Mamaia: ["Constanta"], Sibiu: ["Brasov"], Brasov: ["Sibiu"] };

export interface Widening {
  /** what changes, in words: "Drop the city" */
  action: string;
  filters: ResolvedFilters;
}

export function wideningCandidates(f: ResolvedFilters): Widening[] {
  const out: Widening[] = [];
  const hasCity = f.cities.length > 0 || f.unknownCities.length > 0;

  const near = [...new Set(f.cities.flatMap((c) => NEARBY_CITIES[c] ?? []))].filter((c) => !f.cities.includes(c));
  if (hasCity && near.length && f.unknownCities.length === 0) {
    out.push({ action: `Include ${near.join(" and ")}`, filters: { ...f, cities: [...f.cities, ...near] } });
  }
  if (hasCity) out.push({ action: "Drop the city", filters: { ...f, cities: [], unknownCities: [] } });
  if (f.from && f.to) {
    // a softer step first: two weeks either side, then drop the dates
    const shift = (iso: string, days: number) => new Date(Date.parse(iso) + days * 86_400_000).toISOString().slice(0, 10);
    out.push({ action: "Look two weeks either side", filters: { ...f, from: shift(f.from, -14), to: shift(f.to, 14) } });
  }
  if (f.from || f.to) out.push({ action: "Drop the dates", filters: { ...f, from: null, to: null } });
  if (f.maxPriceCents !== null) out.push({ action: "Drop the price limit", filters: { ...f, maxPriceCents: null } });
  if (f.tags.length) out.push({ action: "Drop the tags", filters: { ...f, tags: [] } });
  if (f.availableOnly) out.push({ action: "Include sold-out events", filters: { ...f, availableOnly: false } });
  return out;
}
