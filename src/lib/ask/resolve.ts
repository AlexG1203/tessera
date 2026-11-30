import { resolveDate } from "./dates";
import { CITY_ALIASES, fold } from "./rules";
import { emptyResolved, type ModelFilters, type ResolvedFilters, type Vocabulary } from "./types";

/**
 * Grounding (plan 33.3): whatever the interpreter produced (the model or the rules), the database only ever receives
 * values that exist in the catalog. A tag that is not in the data is DROPPED and reported, never turned into some other
 * filter; a place with no events is kept as an "unknown city" so the answer is an honest "nothing there", not a quiet widening.
 */
export interface Resolution {
  filters: ResolvedFilters;
  /** a quiet note shown to the user: what was ignored and why */
  notes: string[];
  droppedTags: string[];
  /** human labels for the chips, one per active filter, in a stable order */
  dateLabel: string | null;
}

export function resolveFilters(m: ModelFilters, vocab: Vocabulary, now: Date, opts: { unknownCities?: string[]; leftover?: string } = {}): Resolution {
  const out = emptyResolved();
  const notes: string[] = [];

  out.categories = [...new Set(m.categories)];

  // tags: only values that exist in the published catalog
  const vocabTags = new Map(vocab.tags.map((t) => [fold(t), t]));
  const droppedTags: string[] = [];
  for (const raw of m.tags) {
    const hit = vocabTags.get(fold(raw));
    if (hit) { if (!out.tags.includes(hit)) out.tags.push(hit); } else droppedTags.push(raw);
  }
  if (droppedTags.length) notes.push(`Ignored: ${droppedTags.join(", ")}`);

  // cities: vocabulary first, then the alias map; anything else is kept as unknown (and finds nothing, honestly)
  const vocabCities = new Map(vocab.cities.map((c) => [fold(c), c]));
  const unknown = new Set(opts.unknownCities ?? []);
  for (const raw of m.cities) {
    const key = fold(raw);
    const canon = vocabCities.get(key) ?? (CITY_ALIASES[key] ? vocabCities.get(fold(CITY_ALIASES[key]!)) ?? null : null);
    if (canon) { if (!out.cities.includes(canon)) out.cities.push(canon); }
    else unknown.add(raw.trim().replace(/^./, (c) => c.toUpperCase()));
  }
  out.unknownCities = [...unknown].slice(0, 4);

  // price: all-in euros to cents, bounded
  if (m.max_price_eur !== null) {
    const cents = Math.round(m.max_price_eur * 100);
    if (cents >= 1 && cents <= 100_000) out.maxPriceCents = cents;
    else notes.push("Ignored the price limit: it was out of range");
  }

  // dates
  let dateLabel: string | null = null;
  const d = resolveDate({ kind: m.date_kind, month: m.date_month, season: m.date_season, year: m.date_year, from: m.date_from, to: m.date_to }, now);
  if (d.ok && d.range) { out.from = d.range.from; out.to = d.range.to; dateLabel = d.label; }
  else if (!d.ok) notes.push("Ignored the dates: they were not clear");

  out.family = m.family_friendly === true;
  out.attendeeAge = m.attendee_age;
  out.availableOnly = m.available_only;

  // Nothing understood at all: fall back to plain text search so "something fun" still returns upcoming events.
  const nothing = !out.categories.length && !out.tags.length && !out.cities.length && !out.unknownCities.length && !out.from && out.maxPriceCents === null && !out.family && out.attendeeAge === null && !out.availableOnly;
  if (nothing && opts.leftover && opts.leftover.trim().length >= 2) {
    out.q = opts.leftover.trim().slice(0, 200);
    notes.push("No specific filters detected, so we searched the text");
  } else if (nothing) {
    notes.push("No specific filters detected");
  }
  return { filters: out, notes, droppedTags, dateLabel };
}
