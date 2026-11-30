import { z } from "zod";

/**
 * The ONLY thing the language model may produce: a filter object. It never sees or returns event names, prices of events,
 * availability, ids or free text results, so it cannot invent an event (blueprint 7.3). Dates are SYMBOLIC (the model does
 * no calendar arithmetic); the server resolves them.
 */
export const DATE_KINDS = [
  "none", "today", "tomorrow", "this_weekend", "next_weekend", "this_week", "next_week", "this_month", "next_month", "month", "season", "range",
] as const;
export type DateKind = (typeof DATE_KINDS)[number];

export const SEASONS = ["spring", "summer", "autumn", "winter"] as const;
export type Season = (typeof SEASONS)[number];

export const CATEGORY_VALUES = ["festival", "concert", "club", "conference", "sports", "culture"] as const;

const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable();

/** `.strict()`: an unknown key from the model is a rejection, not something to ignore. */
export const ModelFiltersSchema = z
  .object({
    categories: z.array(z.enum(CATEGORY_VALUES)).max(6),
    tags: z.array(z.string().min(1).max(40)).max(6),
    cities: z.array(z.string().min(1).max(40)).max(4),
    date_kind: z.enum(DATE_KINDS),
    date_month: z.number().int().min(1).max(12).nullable(),
    date_season: z.enum(SEASONS).nullable(),
    date_year: z.number().int().min(2000).max(2100).nullable(),
    date_from: isoDay,
    date_to: isoDay,
    max_price_eur: z.number().min(0).max(100_000).nullable(),
    family_friendly: z.boolean().nullable(),
    attendee_age: z.number().int().min(0).max(99).nullable(),
    available_only: z.boolean(),
  })
  .strict();
export type ModelFilters = z.infer<typeof ModelFiltersSchema>;

export const emptyModelFilters = (): ModelFilters => ({
  categories: [], tags: [], cities: [], date_kind: "none", date_month: null, date_season: null, date_year: null,
  date_from: null, date_to: null, max_price_eur: null, family_friendly: null, attendee_age: null, available_only: false,
});

/** What the database receives, after the server has resolved and grounded everything. Also the body of "remove a chip". */
export interface ResolvedFilters {
  categories: string[];
  tags: string[];
  cities: string[];
  /** places the user named that no event is in: kept as a filter so the answer is honestly "none", never silently widened */
  unknownCities: string[];
  from: string | null;
  to: string | null;
  maxPriceCents: number | null;
  family: boolean;
  attendeeAge: number | null;
  availableOnly: boolean;
  /** free-text fallback: used only when nothing else could be understood */
  q: string | null;
}

export const emptyResolved = (): ResolvedFilters => ({
  categories: [], tags: [], cities: [], unknownCities: [], from: null, to: null, maxPriceCents: null, family: false, attendeeAge: null, availableOnly: false, q: null,
});

/** The body accepted by POST /api/ask when the buyer removes a chip: filters only, no model call. */
export const resolvedFiltersSchema = z
  .object({
    categories: z.array(z.enum(CATEGORY_VALUES)).max(6),
    tags: z.array(z.string().min(1).max(40)).max(12),
    cities: z.array(z.string().min(1).max(40)).max(8),
    unknownCities: z.array(z.string().min(1).max(40)).max(8),
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
    maxPriceCents: z.number().int().min(0).max(100_000).nullable(),
    family: z.boolean(),
    attendeeAge: z.number().int().min(0).max(99).nullable(),
    availableOnly: z.boolean(),
    q: z.string().max(200).nullable(),
  })
  .strict();

export interface Vocabulary {
  tags: string[];
  cities: string[];
  categories: string[];
}

export type FallbackReason = "disabled" | "no_key" | "timeout" | "api_error" | "refusal" | "invalid_json" | "schema";
export type AskMode = "rules" | "model" | "rules_fallback";
