import { handler } from "@/lib/api/handler";
import { ApiError } from "@/lib/api/errors";
import { getEnv } from "@/lib/config/env";
import { promoCodeSchema } from "@/lib/schemas/studio";
import { uuidParam } from "@/lib/schemas/holds";
import { failed, userDb } from "@/lib/studio/db";

/** POST /api/studio/events/:id/promo: create a promo code (should-have S1, FEATURE_PROMO). Runs as the organizer, so row-level security decides who may. */
export const POST = handler({
  auth: "user",
  body: promoCodeSchema,
  rateLimit: { name: "studio-write", limit: { max: 60, perSeconds: 60 } },
  status: 201,
  run: async ({ body, params }) => {
    if (!getEnv().FEATURE_PROMO) throw new ApiError("not_found", 404);
    const id = uuidParam.safeParse(params.id);
    if (!id.success) throw new ApiError("not_found", 404);
    const db = await userDb();
    const { data: ev } = await db.from("events").select("id").eq("id", id.data).maybeSingle();
    if (!ev) throw new ApiError("not_found", 404);
    const { data, error } = await db.from("promo_codes").insert({ event_id: id.data, ...body, max_uses: body.max_uses ?? null, valid_from: body.valid_from ?? null, valid_to: body.valid_to ?? null })
      .select("id, code, kind, value, max_uses, used_count, valid_from, valid_to, is_active").single();
    if (error) {
      if (error.code === "23505") throw new ApiError("conflict", 409, "That code already exists for this event.");
      if (error.code === "42501") throw new ApiError("forbidden", 403, "You do not have access to this.");
      failed(error);
    }
    return data;
  },
});
