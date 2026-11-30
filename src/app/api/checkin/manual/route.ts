import { getEnv } from "@/lib/config/env";
import { handler } from "@/lib/api/handler";
import { fromPgError } from "@/lib/api/errors";
import { manualCheckInSchema } from "@/lib/schemas/door";
import { createAdminSupabase } from "@/lib/supabase/admin";

/** POST /api/checkin/manual: the door LEAD lets someone in without a code. A reason is required and written to the audit log. */
export const POST = handler({
  auth: "user",
  body: manualCheckInSchema,
  rateLimit: { name: "checkin", limit: { max: 60, perSeconds: 60 } },
  run: async ({ user, body }) => {
    const env = getEnv();
    const { data, error } = await createAdminSupabase().rpc("check_in", {
      p_scanner: user!.id, p_event: body.event_id, p_ticket: body.ticket_id, p_token_event: null, p_token_ver: null,
      p_gate: body.gate ?? "Main", p_method: "manual", p_reason: body.reason, p_always_open: env.DEMO_DOOR_ALWAYS_OPEN, p_window_minutes: env.DOOR_ENTRY_WINDOW_BEFORE_MINUTES,
    });
    if (error) throw fromPgError(error);
    return data;
  },
});
