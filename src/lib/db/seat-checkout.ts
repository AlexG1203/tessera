import "server-only";
import { fromPgError } from "@/lib/api/errors";
import { feeCents } from "@/lib/domain/pricing";
import { createAdminSupabase } from "@/lib/supabase/admin";

export interface SeatCheckoutDTO {
  planId: string; seatId: string; planName: string; expiresAt: string; serverNow: string;
  tier: { id: string; name: string; priceCents: number; feeCents: number };
  event: { id: string; slug: string; title: string; startsAt: string; endsAt: string; venueName: string; city: string };
  totalCents: number;
  /** the seat already has an order (a refresh, or a retry after a failed payment): the order page continues it */
  orderId: string | null;
  seatStatus: string;
}

/** What a seat owner sees at checkout. Only the seat's owner gets anything: someone else's seat is null (a not-found). */
export async function getSeatCheckout(userId: string, planId: string, seatId: string, slug: string): Promise<SeatCheckoutDTO | null> {
  if (!/^[0-9a-f-]{36}$/i.test(planId) || !/^[0-9a-f-]{36}$/i.test(seatId)) return null;
  const admin = createAdminSupabase();
  const { data: s, error } = await admin
    .from("crew_seats")
    .select("id, plan_id, user_id, status, order_id, ticket_types(id, name, price_cents), crew_plans(id, name, status, expires_at, events(id, slug, title, starts_at, ends_at, venues(name, city)))")
    .eq("id", seatId).eq("plan_id", planId).maybeSingle();
  if (error) throw fromPgError(error);
  if (!s || s.user_id !== userId) return null;
  type One<T> = T | T[];
  const first = <T,>(v: One<T>): T => (Array.isArray(v) ? v[0]! : v);
  const tt = first(s.ticket_types as One<{ id: string; name: string; price_cents: number }>);
  const plan = first(s.crew_plans as One<{ id: string; name: string; status: string; expires_at: string; events: One<{ id: string; slug: string; title: string; starts_at: string; ends_at: string; venues: One<{ name: string; city: string }> }> }>);
  const ev = first(plan.events);
  if (ev.slug !== slug) return null;
  const venue = first(ev.venues);
  const fee = feeCents(tt.price_cents);
  return {
    planId, seatId, planName: plan.name, expiresAt: plan.expires_at, serverNow: new Date().toISOString(),
    tier: { id: tt.id, name: tt.name, priceCents: tt.price_cents, feeCents: fee },
    event: { id: ev.id, slug: ev.slug, title: ev.title, startsAt: ev.starts_at, endsAt: ev.ends_at, venueName: venue.name, city: venue.city },
    totalCents: tt.price_cents + fee, orderId: s.order_id, seatStatus: s.status,
  };
}
