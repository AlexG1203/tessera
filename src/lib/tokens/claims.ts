import { z } from "zod";

/** Claims of a ticket token (blueprint §7): tid, eid, ver, iat, exp = iat + 60 s. No personal data is ever included. */
export const TICKET_TOKEN_ISSUER = "tessera";
export const TICKET_TOKEN_AUDIENCE = "tessera-door";
export const MAX_TOKEN_LIFETIME_SECONDS = 60;

export const TicketClaimsSchema = z.object({
  tid: z.string().uuid(),
  eid: z.string().uuid(),
  ver: z.number().int().min(1),
  iat: z.number().int(),
  exp: z.number().int(),
});
export type TicketClaims = z.infer<typeof TicketClaimsSchema>;

export type VerifyFailure = "malformed" | "bad_signature" | "expired" | "unknown_kid";
export type VerifyResult = { ok: true; claims: TicketClaims } | { ok: false; reason: VerifyFailure };
