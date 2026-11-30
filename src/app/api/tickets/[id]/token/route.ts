import { getEnv } from "@/lib/config/env";
import { handler } from "@/lib/api/handler";
import { ApiError } from "@/lib/api/errors";
import { getTicket } from "@/lib/db/tickets";
import { uuidParam } from "@/lib/schemas/holds";
import { mintTicketToken } from "@/lib/tokens/sign";

/**
 * GET /api/tickets/:id/token: a fresh 60-second Living Ticket token for the owner's own VALID ticket.
 * The token is signed with the server's clock and carries only ids and the credential version, never a name or an email.
 * A ticket that is used, refunded or cancelled, or whose event was cancelled, gets no token at all (409), so a screenshot
 * of an old QR is worthless within a minute and a refunded ticket cannot be shown.
 */
export const GET = handler({
  auth: "user",
  run: async ({ user, params, requestId }) => {
    const id = uuidParam.safeParse(params.id);
    if (!id.success) throw new ApiError("not_found", 404);
    const env = getEnv();
    const ticket = await getTicket(user!.id, id.data);
    if (!ticket) throw new ApiError("not_found", 404);
    if (ticket.status !== "valid") throw new ApiError("ticket_not_valid", 409, "This ticket can no longer be used for entry.", undefined, { status: ticket.status });
    if (ticket.event.status === "cancelled") throw new ApiError("ticket_not_valid", 409, "This event was cancelled.", undefined, { status: "event_cancelled" });

    const minted = await mintTicketToken(
      { signingKid: env.QR_SIGNING_KID, privateKeyB64: env.QR_SIGNING_PRIVATE_KEY_B64, publicKeysJson: env.QR_PUBLIC_KEYS_JSON },
      { ticketId: ticket.id, eventId: ticket.event.id, credentialVersion: ticket.credentialVersion },
      env.QR_TOKEN_TTL_SECONDS,
    );
    void requestId;
    return {
      token: minted.token,
      issued_at: new Date(minted.issuedAt * 1000).toISOString(),
      expires_at: new Date(minted.expiresAt * 1000).toISOString(),
      server_now: new Date(minted.serverNow).toISOString(),
      refresh_after_seconds: env.QR_REFRESH_SECONDS,
    };
  },
});
