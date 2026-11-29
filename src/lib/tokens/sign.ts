import "server-only";
import { SignJWT } from "jose";
import { TICKET_TOKEN_AUDIENCE, TICKET_TOKEN_ISSUER } from "./claims";
import { loadSigningKey, type KeyConfig } from "./keys";

export interface MintInput {
  ticketId: string;
  eventId: string;
  credentialVersion: number;
}

/** Mint a 60-second token. Time comes from the SERVER, so the holder's phone clock is irrelevant (blueprint §7). */
export async function mintTicketToken(cfg: KeyConfig, input: MintInput, ttlSeconds = 60, nowMs = Date.now()) {
  const { kid, key } = await loadSigningKey(cfg);
  const iat = Math.floor(nowMs / 1000);
  const exp = iat + ttlSeconds;
  const token = await new SignJWT({ tid: input.ticketId, eid: input.eventId, ver: input.credentialVersion })
    .setProtectedHeader({ alg: "EdDSA", typ: "JWT", kid })
    .setIssuer(TICKET_TOKEN_ISSUER)
    .setAudience(TICKET_TOKEN_AUDIENCE)
    .setIssuedAt(iat)
    .setExpirationTime(exp)
    .sign(key);
  return { token, issuedAt: iat, expiresAt: exp, serverNow: nowMs };
}
