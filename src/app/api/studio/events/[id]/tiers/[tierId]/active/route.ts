import { handler } from "@/lib/api/handler";
import { ApiError, fromPgError } from "@/lib/api/errors";
import { activeSchema } from "@/lib/schemas/studio";
import { uuidParam } from "@/lib/schemas/holds";
import { createAdminSupabase } from "@/lib/supabase/admin";

/** POST: switch a ticket type on or off. Switching off releases unprotected holds (a payment in flight is never cut off). */
export const POST = handler({
  auth: "user",
  body: activeSchema,
  rateLimit: { name: "studio-write", limit: { max: 60, perSeconds: 60 } },
  run: async ({ user, body, params }) => {
    const tier = uuidParam.safeParse(params.tierId);
    if (!tier.success) throw new ApiError("not_found", 404);
    const { data, error } = await createAdminSupabase().rpc("set_ticket_type_active", { p_actor: user!.id, p_tier: tier.data, p_active: body.active });
    if (error) throw fromPgError(error);
    return data;
  },
});
