import "server-only";
import { ApiError, fromPgError } from "@/lib/api/errors";
import { createServerSupabase } from "@/lib/supabase/server";

/**
 * Organizer writes use the SIGNED-IN USER's own client, so Row Level Security and the guard triggers decide what is allowed:
 * a bug in a route can never grant more than the database does. The role is also checked up front for a clean 403.
 */
export const userDb = createServerSupabase;

/** URL-safe slug from a title. Diacritics are folded with escape sequences (no raw combining characters in the source). */
export const slugify = (title: string) =>
  title.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "event";

/** Throws an ApiError for a failed user-client query (RLS refusals read as 403/404, guard triggers as their own codes). */
export function failed(e: { code?: string; message?: string; details?: string | null }): never {
  if (e.message === "tiers_exceed_capacity") {
    // the guard's DETAIL is "<total> > <capacity>", for example "350 > 300"
    const m = /^(\d+) > (\d+)$/.exec(e.details ?? "");
    throw new ApiError(
      "tiers_exceed_capacity", 422,
      m ? `Tiers total ${m[1]}; capacity is ${m[2]}.` : "The ticket types add up to more than the capacity allows.",
      undefined, m ? { total: Number(m[1]), capacity: Number(m[2]) } : undefined,
    );
  }
  throw fromPgError(e);
}
