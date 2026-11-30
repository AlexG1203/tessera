import "server-only";
import { ApiError, fromPgError } from "@/lib/api/errors";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { getPaymentProvider, type ClientAction } from "./provider";

/** The shape _order_payload returns (see migration 0008). */
export interface OrderPayload {
  order: { id: string; status: string; total_cents: number; subtotal_cents: number; fee_cents: number; hold_id: string; event_id: string; expires_at: string };
  payment: { id: string; provider: "mock" | "stripe"; provider_ref: string | null; status: string; attempt_no: number; amount_cents: number };
  replayed: boolean;
}

/**
 * The step after an order or attempt exists: make sure the provider has a payment for it, store its reference, and
 * tell the browser how to pay. Safe to run again with the same payment: if the reference is already stored, the provider
 * is not called a second time. If the provider is down the order stays pending and the same request can be repeated
 * (plan 21.5 step 3), so the buyer never ends up with two orders.
 */
export async function attachProvider(p: OrderPayload, userId: string): Promise<{ payload: OrderPayload; client: ClientAction }> {
  const provider = getPaymentProvider();
  let ref = p.payment.provider_ref;
  if (!ref) {
    try {
      const created = await provider.createPayment({
        paymentId: p.payment.id,
        orderId: p.order.id,
        amountCents: p.payment.amount_cents,
        currency: "EUR",
        idempotencyKey: `pi:${p.payment.id}`,
        metadata: { payment_id: p.payment.id, order_id: p.order.id, user_id: userId, event_id: p.order.event_id },
      });
      ref = created.providerRef;
    } catch {
      throw new ApiError("payment_provider_unavailable", 502, "We could not reach the payment service. Try again.");
    }
    const { error } = await createAdminSupabase().rpc("set_payment_provider_ref", { p_payment: p.payment.id, p_ref: ref });
    if (error) throw fromPgError(error);
  }
  const client = await provider.clientActionFor({ id: p.payment.id, provider_ref: ref });
  return { payload: { ...p, payment: { ...p.payment, provider_ref: ref } }, client };
}
