import "server-only";
import { createPublicSupabase } from "@/lib/supabase/public";
import { fromPgError } from "@/lib/api/errors";

export interface TierDTO {
  id: string;
  name: string;
  description: string | null;
  priceCents: number;
  feeCents: number;
  allInCents: number;
  available: number;
  perOrderMax: number;
  onSale: boolean;
  soldOut: boolean;
  /** why the tier cannot be bought right now, in words: sold out, not yet on sale, sale ended, off sale */
  state: "available" | "sold_out" | "not_started" | "ended" | "off_sale";
  saleStartsAt: string | null;
  saleEndsAt: string | null;
}

export interface PerformerDTO { name: string; kind: string; role: string | null; slotStart: string | null; headliner: boolean }

export interface EventDetailDTO {
  id: string;
  slug: string;
  title: string;
  summary: string | null;
  description: string | null;
  category: string;
  tags: string[];
  coverUrl: string | null;
  startsAt: string;
  endsAt: string;
  doorsAt: string | null;
  salesStartAt: string | null;
  salesEndAt: string | null;
  status: "published" | "completed" | "cancelled";
  ageMin: number | null;
  maxTicketsPerOrder: number;
  refundPolicy: "none" | "until_7_days_before" | "until_start";
  faq: Array<{ q: string; a: string }>;
  venue: { name: string; city: string; address: string | null; lat: number | null; lng: number | null; capacity: number };
  organizer: { name: string; slug: string; description: string | null };
  lineup: PerformerDTO[];
  tiers: TierDTO[];
  /** "on_sale" | "sold_out" | "off_sale" | "ended" | "cancelled" */
  saleState: "on_sale" | "sold_out" | "off_sale" | "ended" | "cancelled";
  serverNow: string;
}

interface AvailRow {
  ticket_type_id: string; name: string; description: string | null; price_cents: number; fee_cents: number; all_in_cents: number;
  quantity_total: number; quantity_sold: number; held: number; available: number; per_order_max: number; on_sale: boolean; sold_out: boolean; sort: number;
}

/** One event, with live availability. Returns null for an unknown slug OR a draft (a draft is invisible to the public). */
export async function getEventBySlug(slug: string): Promise<EventDetailDTO | null> {
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug) || slug.length > 120) return null;
  const sb = createPublicSupabase();
  const { data: e, error } = await sb
    .from("events")
    .select("id, slug, title, summary, description, category, tags, cover_url, starts_at, ends_at, doors_at, sales_start_at, sales_end_at, status, age_min, max_tickets_per_order, refund_policy, faq, venues(name, city, address, lat, lng, capacity), organizations(name, slug, description)")
    .eq("slug", slug)
    .in("status", ["published", "completed", "cancelled"])
    .maybeSingle();
  if (error) throw fromPgError(error);
  if (!e) return null;

  const [avail, perf, windows] = await Promise.all([
    sb.rpc("get_availability", { p_event: e.id }),
    sb.from("event_performers").select("role, slot_start, headliner, performers(name, kind)").eq("event_id", e.id),
    sb.from("ticket_types").select("id, sale_start_at, sale_end_at").eq("event_id", e.id),
  ]);
  if (avail.error) throw fromPgError(avail.error);
  if (perf.error) throw fromPgError(perf.error);
  if (windows.error) throw fromPgError(windows.error);

  // get_availability decides on_sale with coalesce(tier window, event window); explain the "why not" with the SAME rule
  const win = new Map((windows.data ?? []).map((w: { id: string; sale_start_at: string | null; sale_end_at: string | null }) => [w.id, w]));

  const now = Date.now();
  const tiers: TierDTO[] = ((avail.data ?? []) as AvailRow[]).map((r) => {
    const w = win.get(r.ticket_type_id);
    const startIso = w?.sale_start_at ?? e.sales_start_at;
    const endIso = w?.sale_end_at ?? e.sales_end_at;
    const startsAt = startIso ? Date.parse(startIso) : null;
    const endsAt = endIso ? Date.parse(endIso) : null;
    const state: TierDTO["state"] = r.on_sale
      ? r.available === 0 ? "sold_out" : "available"
      : e.status !== "published" ? "off_sale"
      : startsAt !== null && now < startsAt ? "not_started"
      : endsAt !== null && now > endsAt ? "ended"
      : "off_sale";
    return {
      id: r.ticket_type_id, name: r.name, description: r.description, priceCents: r.price_cents, feeCents: r.fee_cents, allInCents: r.all_in_cents,
      available: r.available, perOrderMax: r.per_order_max, onSale: r.on_sale, soldOut: r.sold_out, state,
      saleStartsAt: startIso, saleEndsAt: endIso,
    };
  });

  const venue = (Array.isArray(e.venues) ? e.venues[0] : e.venues) as EventDetailDTO["venue"] & { capacity: number };
  const org = (Array.isArray(e.organizations) ? e.organizations[0] : e.organizations) as EventDetailDTO["organizer"];
  const lineup: PerformerDTO[] = (perf.data ?? [])
    .map((p: Record<string, unknown>) => {
      const pf = (Array.isArray(p.performers) ? p.performers[0] : p.performers) as { name: string; kind: string };
      return { name: pf.name, kind: pf.kind, role: (p.role as string | null) ?? null, slotStart: (p.slot_start as string | null) ?? null, headliner: Boolean(p.headliner) };
    })
    .sort((a: PerformerDTO, b: PerformerDTO) => Number(b.headliner) - Number(a.headliner) || (a.slotStart ?? "").localeCompare(b.slotStart ?? "") || a.name.localeCompare(b.name));

  const anyBuyable = tiers.some((t) => t.state === "available");
  const saleState: EventDetailDTO["saleState"] =
    e.status === "cancelled" ? "cancelled"
    : e.status === "completed" || Date.parse(e.ends_at) < now ? "ended"
    : anyBuyable ? "on_sale"
    : tiers.length > 0 && tiers.every((t) => t.state === "sold_out") ? "sold_out"
    : "off_sale";

  return {
    id: e.id, slug: e.slug, title: e.title, summary: e.summary, description: e.description, category: e.category, tags: e.tags ?? [], coverUrl: e.cover_url,
    startsAt: e.starts_at, endsAt: e.ends_at, doorsAt: e.doors_at, salesStartAt: e.sales_start_at, salesEndAt: e.sales_end_at, status: e.status,
    ageMin: e.age_min, maxTicketsPerOrder: e.max_tickets_per_order, refundPolicy: e.refund_policy, faq: Array.isArray(e.faq) ? e.faq : [],
    venue, organizer: org, lineup, tiers, saleState, serverNow: new Date(now).toISOString(),
  };
}
