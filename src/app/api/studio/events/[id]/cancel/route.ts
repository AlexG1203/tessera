import { handler } from "@/lib/api/handler";
import { ApiError, fromPgError } from "@/lib/api/errors";
import { getEnv } from "@/lib/config/env";
import { cancelEventSchema } from "@/lib/schemas/studio";
import { uuidParam } from "@/lib/schemas/holds";
import { createAdminSupabase } from "@/lib/supabase/admin";

/**
 * POST /api/studio/events/:id/cancel (should-have S5, behind FEATURE_CANCEL_EVENT). Owner or manager only (the SQL function checks), the version
 * must match, and the body must say confirm: true. Everything else happens in ONE database transaction: tickets, orders, holds, refunds.
 * Idempotent: cancelling a cancelled event returns the first answer.
 */
export const POST = handler({
  auth: "user",
  body: cancelEventSchema,
  rateLimit: { name: "studio-cancel", limit: { max: 6, perSeconds: 60 } },
  run: async ({ user, body, params }) => {
    if (!getEnv().FEATURE_CANCEL_EVENT) throw new ApiError("not_found", 404);
    const id = uuidParam.safeParse(params.id);
    if (!id.success) throw new ApiError("not_found", 404);
    const { data, error } = await createAdminSupabase().rpc("cancel_event", { p_actor: user!.id, p_event: id.data, p_expected_version: body.version });
    if (error) {
      if (error.message === "version_conflict") throw new ApiError("version_conflict", 409, "Someone else changed this. Review the update.", undefined, { current_version: Number(error.details) });
      throw fromPgError(error);
    }
    return data;
  },
});
