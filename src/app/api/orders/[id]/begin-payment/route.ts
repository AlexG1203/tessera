import { getEnv } from "@/lib/config/env";
import { handler } from "@/lib/api/handler";
import { ApiError, fromPgError } from "@/lib/api/errors";
import { beginPaymentSchema } from "@/lib/schemas/orders";
import { uuidParam } from "@/lib/schemas/holds";
import { createAdminSupabase } from "@/lib/supabase/admin";

/**
 * POST /api/orders/:id/begin-payment: the browser calls this immediately BEFORE it confirms with the provider.
 * It marks the attempt as processing and protects the held tickets, so the expiry sweep cannot give them to someone
 * else while a payment is in flight (decision R-08). If this fails (for example hold_expired) the browser must not confirm.
 * Idempotent.
 */
export const POST = handler({
  auth: "user",
  body: beginPaymentSchema,
  rateLimit: { name: "orders", limit: { max: 20, perSeconds: 60 } },
  run: async ({ user, body, params }) => {
    const id = uuidParam.safeParse(params.id);
    if (!id.success) throw new ApiError("order_not_found", 404);
    const admin = createAdminSupabase();
    await admin.rpc("expire_order_if_due", { p_order: id.data }); // lazy expiry first, so a stale order reads as expired
    const { data, error } = await admin.rpc("begin_payment", {
      p_user: user!.id,
      p_order: id.data,
      p_payment: body.payment_id,
      p_protect_seconds: getEnv().PAYMENT_PROTECT_SECONDS,
    });
    if (error) throw fromPgError(error);
    return { ...(data as Record<string, unknown>), server_now: new Date().toISOString() };
  },
});
