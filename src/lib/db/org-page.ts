import "server-only";
import { fromPgError } from "@/lib/api/errors";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { toCard, type EventCardDTO, type SearchRow } from "@/lib/db/events";

export interface OrgPageDTO {
  organization: { name: string; slug: string; description: string | null; logoUrl: string | null };
  events: EventCardDTO[];
}

/** Slugs are lowercase words and dashes (the database enforces it). Anything else cannot match, so it is "not found" without a query. */
export const ORG_SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/**
 * The public organizer page's data: the organization (active only) and its upcoming PUBLISHED events, through the same search
 * function the Explore page uses, so prices and availability always agree. Server only (the function is service-role only).
 */
export async function loadOrgPage(slug: string): Promise<OrgPageDTO | null> {
  if (!ORG_SLUG.test(slug) || slug.length > 80) return null;
  const sb = createAdminSupabase();
  const org = await sb.from("organizations").select("name, slug, description, logo_url").eq("slug", slug).eq("status", "active").maybeSingle();
  if (org.error) throw fromPgError(org.error);
  if (!org.data) return null;
  const rows = await sb.rpc("org_events", { p_org_slug: slug, p_limit: 24 });
  if (rows.error) throw fromPgError(rows.error);
  return {
    organization: { name: org.data.name, slug: org.data.slug, description: org.data.description, logoUrl: org.data.logo_url },
    events: ((rows.data ?? []) as SearchRow[]).map(toCard),
  };
}
