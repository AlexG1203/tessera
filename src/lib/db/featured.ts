import "server-only";
import { createPublicSupabase } from "@/lib/supabase/public";
import { fromPgError } from "@/lib/api/errors";
import { searchEvents, type EventCardDTO } from "./events";
import { thisWeekend } from "@/lib/domain/dates";

/** The home feed's collections. Each is one cheap search_events call; an empty rail is simply not rendered. */
export interface Collection {
  id: string;
  title: string;
  blurb?: string;
  href: string;
  events: EventCardDTO[];
}

/** Flagship events (marked is_featured by the service role; an organizer cannot feature their own event). */
export async function getFeaturedSlugs(): Promise<string[]> {
  const { data, error } = await createPublicSupabase().from("events").select("slug, starts_at").eq("status", "published").eq("is_featured", true).order("starts_at");
  if (error) throw fromPgError(error);
  return (data ?? []).map((r) => r.slug as string);
}

export async function getHomeFeed(now: Date): Promise<{ hero: EventCardDTO | null; featured: EventCardDTO[]; collections: Collection[] }> {
  const wk = thisWeekend(now);
  const [all, weekend, trending, cheap, beyond, slugs] = await Promise.all([
    searchEvents({ limit: 50 }),
    searchEvents({ filters: { from: wk.from, to: wk.to }, limit: 8 }),
    searchEvents({ sort: "popular", limit: 6 }),
    searchEvents({ filters: { maxPriceCents: 3000, available: true }, limit: 8 }),
    searchEvents({ filters: { categories: ["conference", "sports", "culture"] }, limit: 8 }),
    getFeaturedSlugs(),
  ]);
  const featured = slugs.map((s) => all.items.find((e) => e.slug === s)).filter((e): e is EventCardDTO => !!e);
  const collections: Collection[] = [
    { id: "weekend", title: "This weekend", blurb: "Friday to Sunday", href: `/explore?from=${wk.from}&to=${wk.to}`, events: weekend.items },
    { id: "trending", title: "Popular this week", blurb: "Most tickets sold in the last 7 days", href: "/explore?sort=popular", events: trending.items.filter((e) => e.last7dSold > 0) },
    { id: "under30", title: "Under €30", blurb: "All-in price, tickets available now", href: "/explore?maxPrice=30&available=1", events: cheap.items },
    { id: "beyond", title: "Beyond music", blurb: "Conferences, sport and culture", href: "/explore?category=conference&category=sports&category=culture", events: beyond.items },
  ].filter((c) => c.events.length > 0);
  return { hero: featured[0] ?? all.items[0] ?? null, featured: featured.slice(1), collections };
}
