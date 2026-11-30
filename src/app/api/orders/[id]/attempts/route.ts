import { getEnv } from "@/lib/config/env";
import { handler } from "@/lib/api/handler";
import { ApiError, fromPgError } from "@/lib/api/errors";
import { requireIdempotencyKey } from "@/lib/api/idempotency";
import { json } from "@/lib/api/respond";
import { attachProvider, type OrderPayload } from "@/lib/payments/checkout";
import { uuidParam } from "@/lib/schemas/holds";
import { createAdminSupabase } from "@/lib/supabase/admin";

/**
 * POST /api/orders/:id/attempts: another payment attempt on the SAME order after a failure (same tickets, same price).
 * Allowed only while the order is pending and the hold is still effective. Idempotency-Key is per attempt.
 */
export const POST = handler({
  auth: "user",
  rateLimit: { name: "orders", limit: { max: 20, perSeconds: 60 } },
  run: async ({ req, user, params }) => {
    const id = uuidParam.safeParse(params.id);
    if (!id.success) throw new ApiError("order_not_found", 404);
    const key = requireIdempotencyKey(req.headers);
    const admin = createAdminSupabase();
    await admin.rpc("expire_order_if_due", { p_order: id.data });
    const { data, error } = await admin.rpc("create_payment_attempt", {
      p_user: user!.id,
      p_order: id.data,
      p_idem: key,
      p_provider: getEnv().PAYMENT_PROVIDER,
    });
    if (error) throw fromPgError(error);
    const created = data as OrderPayload;
    const { payload, client } = await attachProvider(created, user!.id);
    return json(
      {
        order: payload.order,
        payment: { id: payload.payment.id, provider: payload.payment.provider, status: payload.payment.status, attempt_no: payload.payment.attempt_no, amount_cents: payload.payment.amount_cents },
        client,
        expires_at: payload.order.expires_at,
        replayed: payload.replayed,
        server_now: new Date().toISOString(),
      },
      { status: payload.replayed ? 200 : 201 },
    );
  },
});
