import { handler } from "@/lib/api/handler";
import { ApiError, fromPgError } from "@/lib/api/errors";
import { uuidParam } from "@/lib/schemas/holds";
import { createAdminSupabase } from "@/lib/supabase/admin";

/** GET /api/door/:eventId/occupancy: guests inside now, against capacity. Staff of this event only. */
export const GET = handler({
  auth: "user",
  rateLimit: { name: "door-occupancy", limit: { max: 120, perSeconds: 60 } },
  run: async ({ user, params }) => {
    const id = uuidParam.safeParse(params.eventId);
    if (!id.success) throw new ApiError("not_found", 404);
    const { data, error } = await createAdminSupabase().rpc("door_occupancy", { p_staff: user!.id, p_event: id.data });
    if (error) throw fromPgError(error);
    return data;
  },
});
