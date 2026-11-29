import "server-only";
import { decodeProtectedHeader, errors, jwtVerify } from "jose";
import { MAX_TOKEN_LIFETIME_SECONDS, TICKET_TOKEN_AUDIENCE, TICKET_TOKEN_ISSUER, TicketClaimsSchema, type VerifyResult } from "./claims";
import { loadVerificationKeys, type KeyConfig } from "./keys";

/**
 * Verify a scanned token. Runs BEFORE any database read (blueprint §11): a forged or expired code
 * never causes a query. Only EdDSA is accepted, so "alg: none" and HS256-with-the-public-key attacks fail.
 */
export async function verifyTicketToken(cfg: KeyConfig, token: string, now: Date = new Date()): Promise<VerifyResult> {
  if (typeof token !== "string" || token.length === 0 || token.length > 2048) return { ok: false, reason: "malformed" };
  const parts = token.split(".");
  if (parts.length !== 3 || parts.some((p) => p.length === 0)) return { ok: false, reason: "malformed" };

  let kid: string | undefined;
  try {
    const header = decodeProtectedHeader(token);
    if (header.alg !== "EdDSA") return { ok: false, reason: "bad_signature" }; // rejects none, HS*, RS*, ES*
    kid = header.kid;
  } catch {
    return { ok: false, reason: "malformed" };
  }
  if (!kid) return { ok: false, reason: "unknown_kid" };

  const keys = await loadVerificationKeys(cfg, now);
  const key = keys.get(kid);
  if (!key) return { ok: false, reason: "unknown_kid" };

  try {
    const { payload } = await jwtVerify(token, key, {
      algorithms: ["EdDSA"],
      issuer: TICKET_TOKEN_ISSUER,
      audience: TICKET_TOKEN_AUDIENCE,
      clockTolerance: 0,
      currentDate: now,
    });
    const claims = TicketClaimsSchema.safeParse(payload);
    if (!claims.success) return { ok: false, reason: "malformed" };
    if (claims.data.exp - claims.data.iat > MAX_TOKEN_LIFETIME_SECONDS) return { ok: false, reason: "malformed" }; // refuse long-lived tokens
    return { ok: true, claims: claims.data };
  } catch (e) {
    if (e instanceof errors.JWTExpired) return { ok: false, reason: "expired" };
    if (e instanceof errors.JWTClaimValidationFailed) return { ok: false, reason: "malformed" };
    return { ok: false, reason: "bad_signature" };
  }
}
