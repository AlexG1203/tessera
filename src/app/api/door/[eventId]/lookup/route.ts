import { handler } from "@/lib/api/handler";
import { ApiError, fromPgError } from "@/lib/api/errors";
import { lookupQuerySchema } from "@/lib/schemas/door";
import { uuidParam } from "@/lib/schemas/holds";
import { createAdminSupabase } from "@/lib/supabase/admin";

/** GET /api/door/:eventId/lookup?q=: find a guest by name or ticket code. THIS event only, minimal fields, never a full list. */
export const GET = handler({
  auth: "user",
  query: lookupQuerySchema,
  rateLimit: { name: "door-lookup", limit: { max: 120, perSeconds: 60 } },
  run: async ({ user, query, params }) => {
    const id = uuidParam.safeParse(params.eventId);
    if (!id.success) throw new ApiError("not_found", 404);
    const { data, error } = await createAdminSupabase().rpc("door_lookup", { p_staff: user!.id, p_event: id.data, p_query: query.q ?? "", p_limit: 10 });
    if (error) throw fromPgError(error);
    return data;
  },
});
