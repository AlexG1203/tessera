import "server-only";
import { fromPgError } from "@/lib/api/errors";
import { createAdminSupabase } from "@/lib/supabase/admin";

export interface Analytics {
  funnel: { holds: number; orders: number; paid: number };
  tiers: Array<{ event: string; tier: string; tickets: number; revenue_cents: number }>;
  channels: Array<{ source: string; orders: number; revenue_cents: number }>;
}

/** The analytics read model for an organization, or one of its events. The SQL function re-checks membership and event ownership. */
export async function getAnalytics(userId: string, orgId: string, eventId?: string): Promise<Analytics> {
  const { data, error } = await createAdminSupabase().rpc("studio_analytics", { p_user: userId, p_org: orgId, p_event: eventId ?? null });
  if (error) throw fromPgError(error);
  return data as Analytics;
}
