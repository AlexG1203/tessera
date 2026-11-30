import "server-only";
import { fromPgError } from "@/lib/api/errors";
import { createAdminSupabase } from "@/lib/supabase/admin";

export interface TicketDTO {
  id: string;
  code: string;
  status: "valid" | "used" | "refunded" | "cancelled";
  attendeeName: string;
  tier: string;
  orderId: string;
  issuedAt: string;
  credentialVersion: number;
  event: { id: string; slug: string; title: string; status: string; startsAt: string; endsAt: string; city: string; venueName: string };
}

type Raw = {
  id: string; code: string; status: TicketDTO["status"]; attendee_name: string; issued_at: string; credential_version: number;
  ticket_types: { name: string } | { name: string }[];
  order_items: { order_id: string } | { order_id: string }[];
  events: { id: string; slug: string; title: string; status: string; starts_at: string; ends_at: string; venues: { name: string; city: string } | { name: string; city: string }[] } | { id: string; slug: string; title: string; status: string; starts_at: string; ends_at: string; venues: { name: string; city: string } | { name: string; city: string }[] }[];
};
const one = <T,>(v: T | T[]): T => (Array.isArray(v) ? v[0]! : v);

function toDto(r: Raw): TicketDTO {
  const ev = one(r.events);
  const venue = one(ev.venues);
  return {
    id: r.id, code: r.code, status: r.status, attendeeName: r.attendee_name, tier: one(r.ticket_types).name, orderId: one(r.order_items).order_id,
    issuedAt: r.issued_at, credentialVersion: r.credential_version,
    event: { id: ev.id, slug: ev.slug, title: ev.title, status: ev.status, startsAt: ev.starts_at, endsAt: ev.ends_at, city: venue.city, venueName: venue.name },
  };
}

const COLUMNS =
  "id, code, status, attendee_name, issued_at, credential_version, ticket_types(name), order_items(order_id), events(id, slug, title, status, starts_at, ends_at, venues(name, city))";

/**
 * The signed-in user's tickets. The owner filter is applied here with the verified user id (the service-role client
 * bypasses RLS, so this query is the access check: never remove the `owner_id` filter). Upcoming events first.
 */
export async function listTickets(userId: string): Promise<TicketDTO[]> {
  const { data, error } = await createAdminSupabase().from("tickets").select(COLUMNS).eq("owner_id", userId).order("issued_at", { ascending: false }).limit(200);
  if (error) throw fromPgError(error);
  const rows = (data as unknown as Raw[]).map(toDto);
  const now = Date.now();
  const upcoming = (t: TicketDTO) => Date.parse(t.event.endsAt) >= now && t.status === "valid";
  return rows.sort((a, b) => Number(upcoming(b)) - Number(upcoming(a)) || (upcoming(a) ? Date.parse(a.event.startsAt) - Date.parse(b.event.startsAt) : Date.parse(b.event.startsAt) - Date.parse(a.event.startsAt)));
}

/** One ticket, only if it is the user's. Anything else (foreign, unknown) is null: no existence leak. */
export async function getTicket(userId: string, ticketId: string): Promise<TicketDTO | null> {
  if (!/^[0-9a-f-]{36}$/i.test(ticketId)) return null;
  const { data, error } = await createAdminSupabase().from("tickets").select(COLUMNS).eq("id", ticketId).eq("owner_id", userId).maybeSingle();
  if (error) throw fromPgError(error);
  return data ? toDto(data as unknown as Raw) : null;
}
