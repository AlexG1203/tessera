import "server-only";
import { fromPgError } from "@/lib/api/errors";
import { createAdminSupabase } from "@/lib/supabase/admin";

export interface EventPoint { eventId: string; lat: number; lng: number; venueName: string; city: string }

/** Coordinates for the events the Explore list returned (same ids, so list and map are one filtered set). Events without coordinates are simply absent. */
export async function getEventPoints(ids: string[]): Promise<EventPoint[]> {
  if (ids.length === 0) return [];
  const { data, error } = await createAdminSupabase().rpc("event_points", { p_ids: ids });
  if (error) throw fromPgError(error);
  return ((data ?? []) as Array<{ event_id: string; lat: string | number; lng: string | number; venue_name: string; city: string }>).map((r) => ({
    eventId: r.event_id, lat: Number(r.lat), lng: Number(r.lng), venueName: r.venue_name, city: r.city,
  }));
}
