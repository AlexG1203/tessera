import "server-only";
import { createPublicSupabase } from "@/lib/supabase/public";
import { fromPgError } from "@/lib/api/errors";
import type { Vocabulary } from "./types";

/**
 * The grounded vocabulary: the distinct categories, tags and cities of PUBLISHED events that have not ended. The model is
 * told only these values and everything it returns is checked against them. Cached for 60 s; the cache is read-only data,
 * so one visitor cannot pollute another's.
 */
let cache: { at: number; v: Vocabulary } | undefined;
const TTL_MS = 60_000;

export async function loadVocabulary(): Promise<Vocabulary> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.v;
  const { data, error } = await createPublicSupabase().from("events").select("category, tags, venues(city)").eq("status", "published").gt("ends_at", new Date().toISOString()).limit(500);
  if (error) throw fromPgError(error);
  const tags = new Set<string>(), cities = new Set<string>(), categories = new Set<string>();
  for (const e of (data ?? []) as Array<{ category: string | null; tags: string[] | null; venues: { city: string } | { city: string }[] | null }>) {
    if (e.category) categories.add(e.category);
    for (const t of e.tags ?? []) tags.add(t);
    const v = Array.isArray(e.venues) ? e.venues[0] : e.venues;
    if (v?.city) cities.add(v.city);
  }
  const v: Vocabulary = { tags: [...tags].sort(), cities: [...cities].sort(), categories: [...categories].sort() };
  cache = { at: Date.now(), v };
  return v;
}

/** Tests need a fresh read after changing the catalog. */
export function clearVocabularyCache() { cache = undefined; }
