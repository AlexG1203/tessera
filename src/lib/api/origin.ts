import { ApiError } from "./errors";

/**
 * CSRF layer 2 (blueprint §11): cookies are SameSite=Lax, and every state-changing route also checks the Origin.
 * - The Origin header, when present, must be one of ALLOWED_ORIGINS.
 * - When absent (some same-site fetches), Sec-Fetch-Site must say the request came from our own site.
 * - Webhook and cron routes are exempt here and authenticate by signature / bearer token instead.
 */
export function parseAllowedOrigins(list: string): string[] {
  return list
    .split(",")
    .map((s) => s.trim().replace(/\/+$/, ""))
    .filter(Boolean);
}

export function assertSameOrigin(headers: Pick<Headers, "get">, method: string, allowed: string[]): void {
  if (["GET", "HEAD", "OPTIONS"].includes(method.toUpperCase())) return;
  const origin = headers.get("origin");
  if (origin) {
    if (!allowed.includes(origin.replace(/\/+$/, ""))) throw new ApiError("bad_origin", 403, "This request came from an unexpected origin.");
    return;
  }
  const site = headers.get("sec-fetch-site");
  if (site === "same-origin" || site === "none") return;
  throw new ApiError("bad_origin", 403, "This request came from an unexpected origin.");
}

/** JSON in, JSON out: a mutating request must declare application/json (blocks form-encoded cross-site posts). */
export function assertJson(headers: Pick<Headers, "get">, method: string, hasBody: boolean): void {
  if (!hasBody || ["GET", "HEAD", "OPTIONS", "DELETE"].includes(method.toUpperCase())) return;
  const ct = (headers.get("content-type") ?? "").toLowerCase();
  if (!ct.startsWith("application/json")) throw new ApiError("unsupported_media_type", 415, "Send JSON.");
}
