import "server-only";
import type { User } from "@supabase/supabase-js";
import { connection } from "next/server";
import { ApiError, fromPgError } from "@/lib/api/errors";
import { createServerSupabase } from "@/lib/supabase/server";
import { createAdminSupabase } from "@/lib/supabase/admin";

/**
 * Identity comes from supabase.auth.getUser(), which asks the Auth server to validate the JWT.
 * getSession() alone is NEVER trusted on the server: it only decodes a cookie.
 *
 * `await connection()` first: who is signed in can only be known for a real request. The auth client reads the clock to check whether the
 * token has expired, and Next (Cache Components) reports a clock read during the prerender pass as an error in dev. Saying "this needs a real
 * request" up front is the documented fix, and changes nothing about what the page shows.
 */
export async function getSessionUser(): Promise<User | null> {
  await connection();
  const supabase = await createServerSupabase();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) return null;
  return data.user;
}

export async function requireUser(): Promise<User> {
  const user = await getSessionUser();
  if (!user) throw new ApiError("unauthenticated", 401, "Sign in to continue.");
  return user;
}

export interface Memberships {
  orgs: Array<{ organization_id: string; role: "owner" | "manager" | "viewer" }>;
  staff: Array<{ event_id: string; role: "scanner" | "lead" }>;
}

/** What this user may do, from the membership tables only. There is no global role (decision R-02). */
export async function getMemberships(userId: string): Promise<Memberships> {
  const admin = createAdminSupabase();
  const [orgs, staff] = await Promise.all([
    admin.from("organization_members").select("organization_id, role").eq("user_id", userId),
    admin.from("event_staff").select("event_id, role").eq("user_id", userId),
  ]);
  // Through fromPgError so the operator's log says WHY (a rejected service key, a missing table); the visitor still gets the generic sentence.
  if (orgs.error || staff.error) throw fromPgError((orgs.error ?? staff.error)!);
  return { orgs: (orgs.data ?? []) as Memberships["orgs"], staff: (staff.data ?? []) as Memberships["staff"] };
}

export async function requireOrgRole(userId: string, orgId: string, roles: Array<"owner" | "manager" | "viewer">): Promise<void> {
  const m = await getMemberships(userId);
  const hit = m.orgs.find((o) => o.organization_id === orgId);
  if (!hit || !roles.includes(hit.role)) throw new ApiError("forbidden", 403, "You do not have access to this.");
}

export async function requireEventStaff(userId: string, eventId: string, roles: Array<"scanner" | "lead">): Promise<void> {
  const m = await getMemberships(userId);
  const hit = m.staff.find((s) => s.event_id === eventId);
  if (!hit || !roles.includes(hit.role)) throw new ApiError("forbidden", 403, "You do not have access to this.");
}
