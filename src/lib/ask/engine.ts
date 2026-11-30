import "server-only";
import { searchEvents, type EventCardDTO } from "@/lib/db/events";
import { loadVocabulary } from "./vocab";
import { reasonsFor } from "./reasons";
import { resolveFilters, type Resolution } from "./resolve";
import { cleanQuery, interpretWithRules } from "./rules";
import type { AskMode, FallbackReason, ModelFilters, ResolvedFilters } from "./types";
import { wideningCandidates, type Widening } from "./widen";

export interface AskResult {
  query: string;
  truncated: boolean;
  mode: AskMode;
  fallbackReason: FallbackReason | null;
  filters: ResolvedFilters;
  dateLabel: string | null;
  notes: string[];
  results: Array<{ event: EventCardDTO; reasons: string[] }>;
  total: number;
  /** present only when there are no results and a widening would find some */
  empty: { suggestion: { action: string; filters: ResolvedFilters; example: { title: string; city: string; startsAt: string; fromAllInCents: number | null }; count: number } | null } | null;
}

const LIMIT = 12;

/** Run the database search for already-resolved filters. Parameterised (an RPC call), never string-built. */
export async function runSearch(f: ResolvedFilters) {
  return searchEvents({
    filters: {
      q: f.q ?? undefined, categories: f.categories as never, cities: f.cities, tags: f.tags, from: f.from ?? undefined, to: f.to ?? undefined,
      maxPriceCents: f.maxPriceCents ?? undefined, family: f.family, available: f.availableOnly, sort: "soonest", page: 1,
    },
    sort: f.q && !f.categories.length && !f.tags.length && !f.cities.length ? "popular" : "ask",
    limit: LIMIT,
    unknownCities: f.unknownCities,
  });
}

async function widen(f: ResolvedFilters): Promise<AskResult["empty"]> {
  for (const w of wideningCandidates(f) as Widening[]) {
    const page = await runSearch(w.filters);
    if (page.total > 0) {
      const e = page.items[0]!;
      return { suggestion: { action: w.action, filters: w.filters, count: page.total, example: { title: e.title, city: e.city, startsAt: e.startsAt, fromAllInCents: e.fromAllInCents } } };
    }
  }
  return { suggestion: null };
}

/** Everything after interpretation: grounded filters in, ranked results with reasons out. */
export async function answer(args: { query: string; truncated: boolean; mode: AskMode; fallbackReason: FallbackReason | null; resolution: Resolution; now: Date }): Promise<AskResult> {
  const { resolution, now } = args;
  const page = await runSearch(resolution.filters);
  return {
    query: args.query, truncated: args.truncated, mode: args.mode, fallbackReason: args.fallbackReason,
    filters: resolution.filters, dateLabel: resolution.dateLabel, notes: resolution.notes,
    results: page.items.map((event) => ({ event, reasons: reasonsFor(event, resolution.filters, now) })),
    total: page.total,
    empty: page.total === 0 ? await widen(resolution.filters) : null,
  };
}

/** Interpret a sentence with the rules (no network). The model path, when enabled, produces the same ModelFilters. */
export async function ask(rawQuery: string, now: Date = new Date(), modelFilters?: { filters: ModelFilters; mode: AskMode; reason: FallbackReason | null }): Promise<AskResult> {
  const { text, truncated } = cleanQuery(rawQuery);
  const vocab = await loadVocabulary();
  let mode: AskMode = "rules";
  let reason: FallbackReason | null = null;
  let filters: ModelFilters;
  let unknownCities: string[] = [];
  let leftover = "";
  if (modelFilters) {
    filters = modelFilters.filters; mode = modelFilters.mode; reason = modelFilters.reason;
    if (mode === "rules_fallback" || reason) { const r = interpretWithRules(text, vocab); filters = r.filters; unknownCities = r.unknownCities; leftover = r.leftover; }
  } else {
    const r = interpretWithRules(text, vocab);
    filters = r.filters; unknownCities = r.unknownCities; leftover = r.leftover;
  }
  const resolution = resolveFilters(filters, vocab, now, { unknownCities, leftover });
  return answer({ query: text, truncated, mode, fallbackReason: reason, resolution, now });
}
