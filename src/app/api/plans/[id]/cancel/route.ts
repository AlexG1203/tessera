import { handler } from "@/lib/api/handler";
import { ApiError, fromPgError } from "@/lib/api/errors";
import { uuidParam } from "@/lib/schemas/holds";
import { createAdminSupabase } from "@/lib/supabase/admin";

/** POST: the HOST cancel the plan. Anyone else, including a member, gets a not-found. */
export const POST = handler({
  auth: "user",
  rateLimit: { name: "plan-host", limit: { max: 20, perSeconds: 60 } },
  run: async ({ user, params }) => {
    const id = uuidParam.safeParse(params.id);
    if (!id.success) throw new ApiError("not_found", 404);
    const { data, error } = await createAdminSupabase().rpc("cancel_crew_plan", { p_host: user!.id, p_plan: id.data });
    if (error) throw fromPgError(error);
    return data;
  },
});
