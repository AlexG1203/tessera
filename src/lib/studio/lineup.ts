import "server-only";
import { ApiError, fromPgError } from "@/lib/api/errors";
import { getMemberships } from "@/lib/auth/session";
import { createAdminSupabase } from "@/lib/supabase/admin";

export interface LineupInput { name: string; kind: "artist" | "speaker" | "team" | "other"; role?: string | null; slot_start?: string | null; headliner?: boolean }

/**
 * Replace an event's lineup. Performers are a shared directory organizers cannot write directly, so this runs with the service
 * client, but ONLY after the caller is confirmed as an owner or manager of the event's organization (everything else is a 404/403).
 * Existing performers are matched by name, case-insensitively, so two organizers do not create two "Mira Voss".
 */
export async function replaceLineup(userId: string, eventId: string, items: LineupInput[]) {
  const admin = createAdminSupabase();
  const { data: ev } = await admin.from("events").select("organization_id, status").eq("id", eventId).maybeSingle();
  if (!ev) throw new ApiError("not_found", 404);
  const m = (await getMemberships(userId)).orgs.find((o) => o.organization_id === ev.organization_id);
  if (!m) throw new ApiError("not_found", 404);
  if (m.role === "viewer") throw new ApiError("forbidden", 403, "You do not have access to this.");
  const names = items.map((i) => i.name.trim().toLowerCase());
  if (new Set(names).size !== names.length) throw new ApiError("invalid_request", 400, "Each performer can appear once.");

  const ids: string[] = [];
  for (const i of items) {
    const { data: found } = await admin.from("performers").select("id").ilike("name", i.name.trim().replace(/[\%_]/g, "\$&")).limit(1).maybeSingle();
    if (found) { ids.push(found.id); continue; }
    const { data: made, error } = await admin.from("performers").insert({ name: i.name.trim(), kind: i.kind }).select("id").single();
    if (error) throw fromPgError(error);
    ids.push(made.id);
  }
  const del = await admin.from("event_performers").delete().eq("event_id", eventId);
  if (del.error) throw fromPgError(del.error);
  if (items.length) {
    const ins = await admin.from("event_performers").insert(items.map((i, k) => ({ event_id: eventId, performer_id: ids[k]!, role: i.role ?? null, slot_start: i.slot_start ?? null, headliner: i.headliner ?? false })));
    if (ins.error) throw fromPgError(ins.error);
  }
  return { count: items.length };
}
