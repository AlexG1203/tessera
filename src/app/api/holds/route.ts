import { getEnv } from "@/lib/config/env";
import { handler } from "@/lib/api/handler";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { fromPgError } from "@/lib/api/errors";
import { holdCreateSchema } from "@/lib/schemas/holds";

/** POST /api/holds: hold N tickets of one tier for the signed-in buyer. Replaces their previous hold for the event. */
export const POST = handler({
  auth: "user",
  body: holdCreateSchema,
  rateLimit: { name: "holds", limit: { max: 20, perSeconds: 60 } },
  status: 201,
  run: async ({ user, body }) => {
    const { data, error } = await createAdminSupabase().rpc("reserve_inventory", {
      p_user: user!.id,
      p_ticket_type: body.ticket_type_id,
      p_quantity: body.quantity,
      p_ttl_seconds: getEnv().HOLD_SECONDS_CHECKOUT,
    });
    if (error) throw fromPgError(error);
    return { ...(data as Record<string, unknown>), server_now: new Date().toISOString() };
  },
});
