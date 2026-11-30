import { handler } from "@/lib/api/handler";
import { ApiError, fromPgError } from "@/lib/api/errors";
import { uuidParam } from "@/lib/schemas/holds";
import { createAdminSupabase } from "@/lib/supabase/admin";

/** POST: claim a seat. The database re-checks who may do it; a seat that is not yours reads as not found. */
export const POST = handler({
  auth: "user",
  rateLimit: { name: "plan-seat", limit: { max: 30, perSeconds: 60 } },
  run: async ({ user, params }) => {
    const plan = uuidParam.safeParse(params.id), seat = uuidParam.safeParse(params.seatId);
    if (!plan.success || !seat.success) throw new ApiError("not_found", 404);
    const { data, error } = await createAdminSupabase().rpc("claim_seat", { p_user: user!.id, p_plan: plan.data, p_seat: seat.data });
    if (error) throw fromPgError(error);
    return data;
  },
});
