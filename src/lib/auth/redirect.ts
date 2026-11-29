import { safeNext } from "./safe-next";

/** The subset of memberships needed to pick a destination (kept free of server-only imports so it is unit-testable). */
export interface DestinationInput {
  orgs: Array<{ organization_id: string }>;
  staff: Array<{ event_id: string }>;
}

/**
 * Where to send someone after login (decision R-02). An explicit, safe `next` wins; otherwise the destination follows
 * the user's memberships: an organization member goes to Studio, someone assigned to exactly one event goes to its Door.
 */
export function resolveDestination(m: DestinationInput, next: string | null | undefined): string {
  const safe = safeNext(next);
  if (safe) return safe;
  if (m.orgs.length > 0) return "/studio";
  if (m.staff.length === 1) return `/door/${m.staff[0]!.event_id}`;
  return "/";
}
