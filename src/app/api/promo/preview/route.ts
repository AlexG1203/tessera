import { handler } from "@/lib/api/handler";
import { ApiError, fromPgError } from "@/lib/api/errors";
import { getEnv } from "@/lib/config/env";
import { promoPreviewSchema } from "@/lib/schemas/orders";
import { createAdminSupabase } from "@/lib/supabase/admin";

/**
 * POST /api/promo/preview (should-have S1, behind FEATURE_PROMO): what would this code take off the buyer's own hold? Writes nothing and is not
 * binding: creating the order decides again under a lock. Rate limited, because it tells a caller whether a code exists.
 */
export const POST = handler({
  auth: "user",
  body: promoPreviewSchema,
  rateLimit: { name: "promo-preview", limit: { max: 10, perSeconds: 60 } },
  run: async ({ user, body }) => {
    if (!getEnv().FEATURE_PROMO) throw new ApiError("not_found", 404);
    const { data, error } = await createAdminSupabase().rpc("promo_preview", { p_user: user!.id, p_hold: body.hold_id, p_code: body.code });
    if (error) throw fromPgError(error);
    return data;
  },
});
