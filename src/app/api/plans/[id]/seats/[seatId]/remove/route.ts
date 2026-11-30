import { handler } from "@/lib/api/handler";
import { ApiError, fromPgError } from "@/lib/api/errors";
import { uuidParam } from "@/lib/schemas/holds";
import { createAdminSupabase } from "@/lib/supabase/admin";

/** POST: remove a seat. The database re-checks who may do it; a seat that is not yours reads as not found. */
export const POST = handler({
  auth: "user",
  rateLimit: { name: "plan-seat", limit: { max: 30, perSeconds: 60 } },
  run: async ({ user, params }) => {
    const plan = uuidParam.safeParse(params.id), seat = uuidParam.safeParse(params.seatId);
    if (!plan.success || !seat.success) throw new ApiError("not_found", 404);
    const { data, error } = await createAdminSupabase().rpc("remove_seat", { p_host: user!.id, p_plan: plan.data, p_seat: seat.data });
    if (error) throw fromPgError(error);
    return data;
  },
});
