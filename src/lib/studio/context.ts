import "server-only";
import { notFound, redirect } from "next/navigation";
import { getMemberships, getSessionUser } from "@/lib/auth/session";
import { createAdminSupabase } from "@/lib/supabase/admin";

export type OrgRole = "owner" | "manager" | "viewer";
export interface StudioOrg { id: string; name: string; slug: string; role: OrgRole }
export interface StudioContext {
  userId: string;
  org: StudioOrg;
  orgs: StudioOrg[];
  /** can create, edit and publish (owner or manager) */
  canWrite: boolean;
  /** can export attendees */
  canExport: boolean;
}

/**
 * Who is looking at Studio, and at which organization. The organization comes from `?org=` and is validated against the
 * user's memberships; an organization the user does not belong to is a 404 (no leak of its existence). Signed-out visitors
 * go to sign in; a signed-in user with no organization has no Studio at all.
 */
export async function getStudioContext(requestedOrg: string | undefined, here: string): Promise<StudioContext> {
  const user = await getSessionUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(here)}`);
  const memberships = await getMemberships(user.id);
  if (memberships.orgs.length === 0) notFound();

  const { data, error } = await createAdminSupabase().from("organizations").select("id, name, slug").in("id", memberships.orgs.map((m) => m.organization_id));
  if (error || !data) throw new Error("could not load organizations");
  const orgs: StudioOrg[] = memberships.orgs
    .map((m) => {
      const o = data.find((x) => x.id === m.organization_id);
      return o ? { id: o.id, name: o.name, slug: o.slug, role: m.role } : null;
    })
    .filter((x): x is StudioOrg => x !== null)
    .sort((a, b) => a.name.localeCompare(b.name));

  const org = requestedOrg ? orgs.find((o) => o.id === requestedOrg) : orgs[0];
  if (!org) notFound();
  return { userId: user.id, org, orgs, canWrite: org.role !== "viewer", canExport: org.role !== "viewer" };
}

/** Organizations the user belongs to, for the Studio frame (name and role only). */
export async function listUserOrgs(userId: string): Promise<StudioOrg[]> {
  const memberships = await getMemberships(userId);
  if (memberships.orgs.length === 0) return [];
  const { data } = await createAdminSupabase().from("organizations").select("id, name, slug").in("id", memberships.orgs.map((m) => m.organization_id));
  return memberships.orgs
    .map((m) => { const o = data?.find((x) => x.id === m.organization_id); return o ? { id: o.id, name: o.name, slug: o.slug, role: m.role } : null; })
    .filter((x): x is StudioOrg => x !== null)
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** The same check for a route that names an event: the event's organization must be one the user belongs to. */
export async function requireEventAccess(userId: string, eventId: string): Promise<{ orgId: string; role: OrgRole }> {
  const admin = createAdminSupabase();
  const { data: ev } = await admin.from("events").select("organization_id").eq("id", eventId).maybeSingle();
  if (!ev) notFound();
  const m = (await getMemberships(userId)).orgs.find((o) => o.organization_id === ev.organization_id);
  if (!m) notFound(); // another organization's event reads exactly like a missing one
  return { orgId: ev.organization_id, role: m.role };
}
