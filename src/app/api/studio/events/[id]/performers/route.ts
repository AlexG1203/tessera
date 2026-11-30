import { handler } from "@/lib/api/handler";
import { ApiError } from "@/lib/api/errors";
import { performerSetSchema } from "@/lib/schemas/studio";
import { uuidParam } from "@/lib/schemas/holds";
import { replaceLineup } from "@/lib/studio/lineup";

/** PUT /api/studio/events/:id/performers: set the whole lineup (at most 20). */
export const PUT = handler({
  auth: "user",
  body: performerSetSchema,
  rateLimit: { name: "studio-write", limit: { max: 60, perSeconds: 60 } },
  run: async ({ user, body, params }) => {
    const id = uuidParam.safeParse(params.id);
    if (!id.success) throw new ApiError("not_found", 404);
    return replaceLineup(user!.id, id.data, body.performers);
  },
});
