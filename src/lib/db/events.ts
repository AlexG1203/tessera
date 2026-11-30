import "server-only";
import { createPublicSupabase } from "@/lib/supabase/public";
import { ApiError, fromPgError } from "@/lib/api/errors";
import { PAGE_SIZE, type EventFilters } from "@/lib/schemas/events-query";

/** One row of search_events(), in the shape the UI uses. Money is integer cents. */
export interface EventCardDTO {
  id: string;
  slug: string;
  title: string;
  summary: string | null;
  category: string;
  tags: string[];
  coverUrl: string | null;
  startsAt: string;
  endsAt: string;
  city: string;
  venueName: string;
  organizerName: string;
  ageMin: number | null;
  fromAllInCents: number | null;
  purchasableTiers: number;
  soldOut: boolean;
  last7dSold: number;
  matchedTags: number;
  cheapestTierName: string | null;
  cheapestTierLeft: number | null;
}

export interface EventPage {
  items: EventCardDTO[];
  total: number;
  page: number;
  pageCount: number;
}

export interface SearchRow {
  event_id: string; slug: string; title: string; summary: string | null; category: string; tags: string[]; cover_url: string | null;
  starts_at: string; ends_at: string; city: string; venue_name: string; organizer_name: string; age_min: number | null;
  from_all_in_cents: number | null; purchasable_tiers: number; sold_out: boolean; last7d_sold: number; matched_tags: number;
  cheapest_tier_name: string | null; cheapest_tier_left: number | null; total_count: number | string;
}

export const toCard = (r: SearchRow): EventCardDTO => ({
  id: r.event_id, slug: r.slug, title: r.title, summary: r.summary, category: r.category, tags: r.tags ?? [], coverUrl: r.cover_url,
  startsAt: r.starts_at, endsAt: r.ends_at, city: r.city, venueName: r.venue_name, organizerName: r.organizer_name, ageMin: r.age_min,
  fromAllInCents: r.from_all_in_cents, purchasableTiers: r.purchasable_tiers, soldOut: r.sold_out, last7dSold: r.last7d_sold,
  matchedTags: r.matched_tags, cheapestTierName: r.cheapest_tier_name, cheapestTierLeft: r.cheapest_tier_left,
});

export interface SearchArgs {
  filters?: Partial<EventFilters>;
  /** override: the unified sort for Ask is "ask" */
  sort?: string;
  limit?: number;
  offset?: number;
  unknownCities?: string[];
}

export async function searchEvents(args: SearchArgs = {}): Promise<EventPage> {
  const f = args.filters ?? {};
  const limit = args.limit ?? PAGE_SIZE;
  const page = f.page ?? 1;
  const offset = args.offset ?? (page - 1) * limit;
  const { data, error } = await createPublicSupabase().rpc("search_events", {
    p_q: f.q ?? null,
    p_categories: f.categories?.length ? f.categories : null,
    p_tags: f.tags?.length ? f.tags : null,
    p_cities: f.cities?.length ? f.cities : null,
    p_unknown_cities: args.unknownCities?.length ? args.unknownCities : null,
    p_from: f.from ?? null,
    p_to: f.to ?? null,
    p_max_price_cents: f.maxPriceCents ?? null,
    p_family: f.family ? true : null,
    p_age: null,
    p_available_only: f.available ?? false,
    p_sort: args.sort ?? f.sort ?? "soonest",
    p_limit: limit,
    p_offset: offset,
  });
  if (error) throw fromPgError(error);
  const rows = (data ?? []) as SearchRow[];
  const total = rows.length ? Number(rows[0]!.total_count) : 0;
  return { items: rows.map(toCard), total, page, pageCount: Math.max(1, Math.ceil(total / limit)) };
}

/** Facets for the filter panel: what actually exists in the published catalog (cities, tags), most common first. */
export async function listFacets(): Promise<{ cities: string[]; tags: string[]; maxPriceCents: number }> {
  const { items } = await searchEvents({ limit: 50 });
  const count = (xs: string[]) => [...xs.reduce((m, x) => m.set(x, (m.get(x) ?? 0) + 1), new Map<string, number>())].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([k]) => k);
  return {
    cities: count(items.map((e) => e.city)),
    tags: count(items.flatMap((e) => e.tags)).slice(0, 14),
    maxPriceCents: Math.max(3000, ...items.map((e) => e.fromAllInCents ?? 0)),
  };
}

export class NotFound extends ApiError {
  constructor() {
    super("not_found", 404, "We could not find that.");
  }
}
