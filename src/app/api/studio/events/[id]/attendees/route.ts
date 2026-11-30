import { z } from "zod";
import { handler } from "@/lib/api/handler";
import { ApiError, fromPgError } from "@/lib/api/errors";
import { uuidParam } from "@/lib/schemas/holds";
import { createAdminSupabase } from "@/lib/supabase/admin";

const query = z.object({
  q: z.string().trim().max(80).optional(),
  status: z.enum(["valid", "used", "refunded", "cancelled"]).optional(),
  after_issued: z.string().optional(),
  after_id: z.string().uuid().optional(),
});

/** GET /api/studio/events/:id/attendees: one row per ticket, newest first, keyset-paginated. Members of the organization only. */
export const GET = handler({
  auth: "user",
  query,
  rateLimit: { name: "studio-read", limit: { max: 240, perSeconds: 60 } },
  run: async ({ user, query: q, params }) => {
    const id = uuidParam.safeParse(params.id);
    if (!id.success) throw new ApiError("not_found", 404);
    const { data, error } = await createAdminSupabase().rpc("studio_attendees", {
      p_user: user!.id, p_event: id.data, p_q: q.q ?? null, p_status: q.status ?? null, p_limit: 50, p_after_issued: q.after_issued ?? null, p_after_id: q.after_id ?? null,
    });
    if (error) throw fromPgError(error);
    return data;
  },
});
