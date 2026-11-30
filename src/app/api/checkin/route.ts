import { getEnv } from "@/lib/config/env";
import { handler } from "@/lib/api/handler";
import { fromPgError } from "@/lib/api/errors";
import { tokenKeyConfig } from "@/lib/door/keys";
import { checkInSchema } from "@/lib/schemas/door";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { verifyTicketToken } from "@/lib/tokens/verify";

/**
 * POST /api/checkin: a scanned Living Ticket. The token is verified HERE first, before any database read: a forged, tampered
 * or expired code never queries a ticket. Such scans are still recorded (against the scanner's event, with no ticket) so there
 * is an audit trail of attempts. A good token goes to check_in(), which decides from the CURRENT state of the ticket and
 * re-checks that the caller is staff of this event. Always answers 200 with a result; a rejection is a result, not an error.
 */
export const POST = handler({
  auth: "user",
  body: checkInSchema,
  rateLimit: { name: "checkin", limit: { max: 120, perSeconds: 60 } },
  run: async ({ user, body }) => {
    const env = getEnv();
    const admin = createAdminSupabase();
    const verified = await verifyTicketToken(tokenKeyConfig(), body.token);
    if (!verified.ok) {
      const { data, error } = await admin.rpc("record_invalid_scan", { p_scanner: user!.id, p_event: body.event_id, p_detail: verified.reason, p_gate: body.gate ?? "Main" });
      if (error) throw fromPgError(error);
      return data;
    }
    const { data, error } = await admin.rpc("check_in", {
      p_scanner: user!.id, p_event: body.event_id, p_ticket: verified.claims.tid, p_token_event: verified.claims.eid, p_token_ver: verified.claims.ver,
      p_gate: body.gate ?? "Main", p_method: "scan", p_reason: null, p_always_open: env.DEMO_DOOR_ALWAYS_OPEN, p_window_minutes: env.DOOR_ENTRY_WINDOW_BEFORE_MINUTES,
    });
    if (error) throw fromPgError(error);
    return data;
  },
});
