import { getEnv } from "@/lib/config/env";
import { handler } from "@/lib/api/handler";
import { fromPgError } from "@/lib/api/errors";
import { requireIdempotencyKey } from "@/lib/api/idempotency";
import { json } from "@/lib/api/respond";
import { cleanVisitorRef } from "@/lib/domain/referral";
import { attachProvider, type OrderPayload } from "@/lib/payments/checkout";
import { orderCreateSchema } from "@/lib/schemas/orders";
import { createAdminSupabase } from "@/lib/supabase/admin";

/**
 * POST /api/orders: turn the buyer's hold into an order and a payment.
 * Money is computed in the database from the tier row at this moment; the body carries no amounts. The same
 * Idempotency-Key always returns the same order (200 on replay, 201 when created), so a double click or a retry
 * after a network error can never create two orders.
 */
export const POST = handler({
  auth: "user",
  body: orderCreateSchema,
  rateLimit: { name: "orders", limit: { max: 10, perSeconds: 60 } },
  run: async ({ req, user, body }) => {
    const key = requireIdempotencyKey(req.headers);
    const { data, error } = await createAdminSupabase().rpc("create_order", {
      p_user: user!.id,
      p_idem: key,
      p_hold: body.hold_id,
      p_provider: getEnv().PAYMENT_PROVIDER,
      p_promo: getEnv().FEATURE_PROMO ? (body.promo ?? null) : null,
      // a visitor-supplied label is only honoured under FEATURE_REFERRAL, and only if it is a valid code that is not one of our own labels
      p_source: getEnv().FEATURE_REFERRAL ? cleanVisitorRef(body.source) : null,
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
