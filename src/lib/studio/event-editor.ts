import "server-only";
import { fromPgError } from "@/lib/api/errors";
import { createAdminSupabase } from "@/lib/supabase/admin";

export interface EditorTier { id: string; name: string; description: string | null; price_cents: number; quantity_total: number; quantity_sold: number; held: number; per_order_max: number; is_active: boolean; sort: number; sale_start_at: string | null; sale_end_at: string | null }
export interface EditorVenue { id: string; name: string; city: string; address: string | null; capacity: number }
export interface EditorPerformer { name: string; kind: "artist" | "speaker" | "team" | "other"; role: string | null; slot_start: string | null; headliner: boolean }
export interface EditorEvent {
  id: string; organization_id: string; slug: string; status: "draft" | "published" | "cancelled" | "completed"; version: number;
  title: string; summary: string | null; description: string | null; category: string | null; tags: string[]; cover_url: string | null;
  starts_at: string | null; ends_at: string | null; doors_at: string | null; sales_start_at: string | null; sales_end_at: string | null;
  capacity: number | null; age_min: number | null; max_tickets_per_order: number; refund_policy: "none" | "until_7_days_before" | "until_start";
  faq: Array<{ q: string; a: string }>; venue_id: string | null; has_orders: boolean;
  tiers: EditorTier[]; venues: EditorVenue[]; performers: EditorPerformer[];
}

/** Everything the wizard and the manager tabs need, read after the page has confirmed the caller belongs to the organization. */
export async function loadEditor(eventId: string): Promise<EditorEvent | null> {
  const admin = createAdminSupabase();
  const { data: e, error } = await admin.from("events").select("*").eq("id", eventId).maybeSingle();
  if (error) throw fromPgError(error);
  if (!e) return null;
  const [tiers, venues, perf, orders] = await Promise.all([
    admin.from("ticket_types").select("id, name, description, price_cents, quantity_total, quantity_sold, per_order_max, is_active, sort, sale_start_at, sale_end_at").eq("event_id", eventId).order("sort").order("name"),
    admin.from("venues").select("id, name, city, address, capacity").or(`organization_id.eq.${e.organization_id},organization_id.is.null`).order("name"),
    admin.from("event_performers").select("role, slot_start, headliner, performers(name, kind)").eq("event_id", eventId),
    admin.from("orders").select("id", { count: "exact", head: true }).eq("event_id", eventId),
  ]);
  for (const r of [tiers, venues, perf, orders]) if (r.error) throw fromPgError(r.error);
  const tierRows = await Promise.all((tiers.data ?? []).map(async (t) => {
    const h = await admin.rpc("tier_held", { p_tier: t.id });
    return { ...t, held: typeof h.data === "number" ? h.data : 0 } as EditorTier;
  }));
  type P = { role: string | null; slot_start: string | null; headliner: boolean; performers: { name: string; kind: EditorPerformer["kind"] } | { name: string; kind: EditorPerformer["kind"] }[] };
  const performers = ((perf.data ?? []) as unknown as P[]).map((p) => { const pf = Array.isArray(p.performers) ? p.performers[0]! : p.performers; return { name: pf.name, kind: pf.kind, role: p.role, slot_start: p.slot_start, headliner: p.headliner }; })
    .sort((a, b) => Number(b.headliner) - Number(a.headliner) || (a.slot_start ?? "").localeCompare(b.slot_start ?? "") || a.name.localeCompare(b.name));
  return {
    id: e.id, organization_id: e.organization_id, slug: e.slug, status: e.status, version: e.version, title: e.title, summary: e.summary, description: e.description,
    category: e.category, tags: e.tags ?? [], cover_url: e.cover_url, starts_at: e.starts_at, ends_at: e.ends_at, doors_at: e.doors_at, sales_start_at: e.sales_start_at,
    sales_end_at: e.sales_end_at, capacity: e.capacity, age_min: e.age_min, max_tickets_per_order: e.max_tickets_per_order, refund_policy: e.refund_policy,
    faq: Array.isArray(e.faq) ? e.faq : [], venue_id: e.venue_id, has_orders: (orders.count ?? 0) > 0, tiers: tierRows, venues: (venues.data ?? []) as EditorVenue[], performers,
  };
}
