import { handler } from "@/lib/api/handler";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { ApiError, fromPgError } from "@/lib/api/errors";
import { uuidParam } from "@/lib/schemas/holds";

/** DELETE /api/holds/:id: give the tickets back. Idempotent (204 whether or not anything was still held). */
export const DELETE = handler({
  auth: "user",
  rateLimit: { name: "holds", limit: { max: 20, perSeconds: 60 } },
  run: async ({ user, params }) => {
    const id = uuidParam.safeParse(params.id);
    if (!id.success) throw new ApiError("not_found", 404);
    const { error } = await createAdminSupabase().rpc("release_hold", { p_user: user!.id, p_hold: id.data });
    if (error) throw fromPgError(error);
    return new Response(null, { status: 204, headers: { "cache-control": "no-store" } });
  },
});
