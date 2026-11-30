import { handler } from "@/lib/api/handler";
import { ApiError, fromPgError } from "@/lib/api/errors";
import { getEnv } from "@/lib/config/env";
import { uuidParam } from "@/lib/schemas/holds";
import { createAdminSupabase } from "@/lib/supabase/admin";

/**
 * POST /api/studio/events/:id/duplicate (should-have S3). Behind FEATURE_DUPLICATE: with the flag off the route does not exist (404).
 * The SQL function checks the role (owner or manager) and does the whole copy in one transaction.
 */
export const POST = handler({
  auth: "user",
  rateLimit: { name: "studio-write", limit: { max: 20, perSeconds: 60 } },
  status: 201,
  run: async ({ user, params }) => {
    if (!getEnv().FEATURE_DUPLICATE) throw new ApiError("not_found", 404);
    const id = uuidParam.safeParse(params.id);
    if (!id.success) throw new ApiError("not_found", 404);
    const { data, error } = await createAdminSupabase().rpc("duplicate_event", { p_actor: user!.id, p_event: id.data });
    if (error) throw fromPgError(error);
    return data;
  },
});
