import { handler } from "@/lib/api/handler";
import { ApiError, fromPgError } from "@/lib/api/errors";
import { getSessionUser } from "@/lib/auth/session";
import { uuidParam } from "@/lib/schemas/holds";
import { createAdminSupabase } from "@/lib/supabase/admin";

/**
 * GET /api/plans/:id: the plan as anyone with the link may see it (public fields only). Signed-in viewers also get their own
 * seat and what they can do. Applies lazy expiry first. Polled every 3 seconds by the plan page.
 */
export const GET = handler({
  auth: "public",
  rateLimit: { name: "plan-read", limit: { max: 120, perSeconds: 60 } },
  run: async ({ params }) => {
    const id = uuidParam.safeParse(params.id);
    if (!id.success) throw new ApiError("not_found", 404);
    const viewer = await getSessionUser().catch(() => null);
    const { data, error } = await createAdminSupabase().rpc("get_plan_view", { p_plan: id.data, p_viewer: viewer?.id ?? null });
    if (error) throw fromPgError(error);
    return data;
  },
});
