import "server-only";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { fromPgError } from "@/lib/api/errors";
import { feeCents } from "@/lib/domain/pricing";

export interface CheckoutDTO {
  holdId: string;
  expiresAt: string;
  serverNow: string;
  quantity: number;
  tier: { id: string; name: string; priceCents: number; feeCents: number };
  event: { id: string; slug: string; title: string; startsAt: string; endsAt: string; venueName: string; city: string };
  subtotalCents: number;
  feesCents: number;
  totalCents: number;
  /** set when this hold already became an order (a refresh in the middle of checkout) */
  orderId: string | null;
}

/**
 * What the checkout page shows, read for the signed-in user only. The totals are computed here from the tier row with
 * the same fee formula the database uses, purely for DISPLAY: the order created afterwards recomputes everything in SQL
 * and its total is what is charged. Returns null when the hold is not this user's, is gone, or is no longer effective
 * (the page then explains and sends the buyer back to the event).
 */
export async function getCheckout(userId: string, holdId: string, slug: string): Promise<CheckoutDTO | null> {
  if (!/^[0-9a-f-]{36}$/i.test(holdId)) return null;
  const admin = createAdminSupabase();
  const { data: hold, error } = await admin
    .from("inventory_holds")
    .select("id, user_id, status, expires_at, crew_plan_id, event_id, inventory_hold_items(id, status, quantity, protected_until, ticket_type_id, ticket_types(id, name, price_cents)), events(id, slug, title, starts_at, ends_at, venues(name, city))")
    .eq("id", holdId)
    .maybeSingle();
  if (error) throw fromPgError(error);
  if (!hold || hold.user_id !== userId || hold.crew_plan_id) return null;

  const ev = (Array.isArray(hold.events) ? hold.events[0] : hold.events) as { id: string; slug: string; title: string; starts_at: string; ends_at: string; venues: { name: string; city: string } | { name: string; city: string }[] } | null;
  const item = (hold.inventory_hold_items ?? [])[0] as { id: string; status: string; quantity: number; protected_until: string | null; ticket_types: { id: string; name: string; price_cents: number } | { id: string; name: string; price_cents: number }[] } | undefined;
  if (!ev || !item || ev.slug !== slug) return null; // the hold belongs to a different event than the URL claims

  const { data: existing } = await admin.from("orders").select("id, status").eq("hold_item_id", item.id).maybeSingle();
  const now = Date.now();
  const alive = item.status === "active" && (Date.parse(hold.expires_at) > now || (item.protected_until !== null && Date.parse(item.protected_until) > now));
  if (!alive && !existing) return null;

  const tt = Array.isArray(item.ticket_types) ? item.ticket_types[0]! : item.ticket_types;
  const venue = Array.isArray(ev.venues) ? ev.venues[0]! : ev.venues;
  const feeEach = feeCents(tt.price_cents); // same formula as the database function (a test compares them)
  return {
    holdId: hold.id,
    expiresAt: hold.expires_at,
    serverNow: new Date(now).toISOString(),
    quantity: item.quantity,
    tier: { id: tt.id, name: tt.name, priceCents: tt.price_cents, feeCents: feeEach },
    event: { id: ev.id, slug: ev.slug, title: ev.title, startsAt: ev.starts_at, endsAt: ev.ends_at, venueName: venue.name, city: venue.city },
    subtotalCents: tt.price_cents * item.quantity,
    feesCents: feeEach * item.quantity,
    totalCents: (tt.price_cents + feeEach) * item.quantity,
    orderId: existing?.id ?? null,
  };
}
