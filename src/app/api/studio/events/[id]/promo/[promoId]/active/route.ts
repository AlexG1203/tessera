import { handler } from "@/lib/api/handler";
import { ApiError } from "@/lib/api/errors";
import { getEnv } from "@/lib/config/env";
import { promoActiveSchema } from "@/lib/schemas/studio";
import { uuidParam } from "@/lib/schemas/holds";
import { failed, userDb } from "@/lib/studio/db";

/** POST /api/studio/events/:id/promo/:promoId/active: switch a promo code on or off. Orders already priced keep their discount. */
export const POST = handler({
  auth: "user",
  body: promoActiveSchema,
  rateLimit: { name: "studio-write", limit: { max: 60, perSeconds: 60 } },
  run: async ({ body, params }) => {
    if (!getEnv().FEATURE_PROMO) throw new ApiError("not_found", 404);
    const id = uuidParam.safeParse(params.id), promo = uuidParam.safeParse(params.promoId);
    if (!id.success || !promo.success) throw new ApiError("not_found", 404);
    const db = await userDb();
    const { data, error } = await db.from("promo_codes").update({ is_active: body.active }).eq("id", promo.data).eq("event_id", id.data).select("id, is_active").maybeSingle();
    if (error) failed(error);
    if (!data) throw new ApiError("not_found", 404);
    return data;
  },
});
