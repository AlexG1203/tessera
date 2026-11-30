import "server-only";
import { fromPgError } from "@/lib/api/errors";
import { createAdminSupabase } from "@/lib/supabase/admin";
import type { PaceState } from "@/lib/domain/pace";

export interface Overview {
  kpis: { revenue_cents: number; tickets_sold: number; orders: number; avg_order_cents: number; revenue_8w_cents: number; revenue_prev_8w_cents: number };
  sales: Array<{ week_start: string; revenue_cents: number; tickets: number }>;
  pace: { event_id: string; slug: string; title: string; sold: number; capacity_active: number; target_to_date: number; state: PaceState } | null;
  server_now: string;
}
export interface RecentOrder { id: string; short_id: string; buyer: string; event: string; event_id: string; tiers: string | null; total_cents: number; status: string; at: string }
export interface StudioEventRow {
  id: string; slug: string; title: string; status: string; starts_at: string | null; capacity: number | null; version: number;
  venue: string | null; city: string | null; sold: number; active_total: number;
}

/** These run as the service role only AFTER the page has resolved the user's membership; each SQL function checks it again. */
export async function getOverview(userId: string, orgId: string) {
  const admin = createAdminSupabase();
  const [o, r, a] = await Promise.all([
    admin.rpc("studio_overview", { p_user: userId, p_org: orgId }),
    admin.rpc("studio_recent_orders", { p_user: userId, p_org: orgId, p_limit: 10 }),
    admin.rpc("studio_refund_alerts", { p_user: userId, p_org: orgId }),
  ]);
  for (const x of [o, r, a]) if (x.error) throw fromPgError(x.error);
  return { overview: o.data as Overview, recent: r.data as RecentOrder[], alerts: a.data as { needs_manual: number } };
}

/** The organization's events with sold counts. Plain reads: the service client is used only after the membership check. */
export async function listOrgEvents(orgId: string): Promise<StudioEventRow[]> {
  const admin = createAdminSupabase();
  const { data, error } = await admin
    .from("events")
    .select("id, slug, title, status, starts_at, capacity, version, venues(name, city), ticket_types(quantity_sold, quantity_total, is_active)")
    .eq("organization_id", orgId)
    .order("starts_at", { ascending: true, nullsFirst: true });
  if (error) throw fromPgError(error);
  type Row = { id: string; slug: string; title: string; status: string; starts_at: string | null; capacity: number | null; version: number;
    venues: { name: string; city: string } | { name: string; city: string }[] | null;
    ticket_types: Array<{ quantity_sold: number; quantity_total: number; is_active: boolean }> };
  return (data as unknown as Row[]).map((e) => {
    const v = Array.isArray(e.venues) ? e.venues[0] : e.venues;
    return {
      id: e.id, slug: e.slug, title: e.title, status: e.status, starts_at: e.starts_at, capacity: e.capacity, version: e.version,
      venue: v?.name ?? null, city: v?.city ?? null,
      sold: e.ticket_types.reduce((n, t) => n + t.quantity_sold, 0), active_total: e.ticket_types.filter((t) => t.is_active).reduce((n, t) => n + t.quantity_total, 0),
    };
  });
}
