import { getEnv } from "@/lib/config/env";
import { handler } from "@/lib/api/handler";
import { ApiError, fromPgError } from "@/lib/api/errors";
import { requireIdempotencyKey } from "@/lib/api/idempotency";
import { json } from "@/lib/api/respond";
import { attachProvider, type OrderPayload } from "@/lib/payments/checkout";
import { uuidParam } from "@/lib/schemas/holds";
import { seatOrderSchema } from "@/lib/schemas/plans";
import { createAdminSupabase } from "@/lib/supabase/admin";

/**
 * POST /api/plans/:id/seats/:seatId/orders: the seat's owner starts paying for THEIR seat (or tries again after a failure).
 * The price comes from the seat's tier in the database. Same payment tail as a single purchase, one order per seat.
 */
export const POST = handler({
  auth: "user",
  body: seatOrderSchema,
  rateLimit: { name: "orders", limit: { max: 10, perSeconds: 60 } },
  run: async ({ req, user, body, params }) => {
    const plan = uuidParam.safeParse(params.id), seat = uuidParam.safeParse(params.seatId);
    if (!plan.success || !seat.success) throw new ApiError("not_found", 404);
    const key = requireIdempotencyKey(req.headers);
    const { data, error } = await createAdminSupabase().rpc("create_seat_order", {
      p_user: user!.id, p_idem: key, p_plan: plan.data, p_seat: seat.data, p_provider: getEnv().PAYMENT_PROVIDER, p_source: body.source ?? "crew",
    });
    if (error) throw fromPgError(error);
    const { payload, client } = await attachProvider(data as OrderPayload, user!.id);
    return json({
      order: payload.order,
      payment: { id: payload.payment.id, provider: payload.payment.provider, status: payload.payment.status, attempt_no: payload.payment.attempt_no, amount_cents: payload.payment.amount_cents },
      client, expires_at: payload.order.expires_at, replayed: payload.replayed, server_now: new Date().toISOString(),
    }, { status: payload.replayed ? 200 : 201 });
  },
});
