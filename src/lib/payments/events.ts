/**
 * Turn a provider event into the arguments of apply_payment_event(). Pure, so it is unit-tested without a network. The route
 * verifies the signature FIRST; this only decides what the verified event means. Anything we do not act on is `ignored`
 * (acknowledged with 200 so the provider stops resending it), never an error.
 */
export interface NormalizedEvent {
  provider: "stripe";
  eventId: string;
  type: "payment_succeeded" | "payment_failed" | "payment_canceled" | "payment_processing" | "refund_succeeded" | "refund_failed";
  /** the provider's id for the object: the PaymentIntent for payments, the Refund for refunds */
  ref: string;
  /** our own payment id, if the provider carries it back in metadata (a second way to find the payment) */
  paymentId: string | null;
  amountCents: number | null;
  failure: string | null;
  summary: Record<string, unknown>;
}

/** The slice of a Stripe event this reads. Declared here so a test can build one without the Stripe library. */
export interface StripeLikeEvent {
  id: string;
  type: string;
  data: { object: Record<string, unknown> };
}

const str = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v : null);
const int = (v: unknown): number | null => (typeof v === "number" && Number.isInteger(v) ? v : null);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function normalizeStripeEvent(e: StripeLikeEvent): NormalizedEvent | { ignored: true; type: string } {
  const o = e.data.object;
  const metaPayment = str((o.metadata as Record<string, unknown> | undefined)?.payment_id);
  const paymentId = metaPayment && UUID.test(metaPayment) ? metaPayment : null;
  const base = { provider: "stripe" as const, eventId: e.id, paymentId, summary: { type: e.type } };

  switch (e.type) {
    case "payment_intent.succeeded":
      return { ...base, type: "payment_succeeded", ref: str(o.id) ?? "", amountCents: int(o.amount_received) ?? int(o.amount), failure: null };
    case "payment_intent.payment_failed":
      return { ...base, type: "payment_failed", ref: str(o.id) ?? "", amountCents: null, failure: str((o.last_payment_error as Record<string, unknown> | undefined)?.code) ?? "failed" };
    case "payment_intent.canceled":
      return { ...base, type: "payment_canceled", ref: str(o.id) ?? "", amountCents: null, failure: "canceled" };
    case "payment_intent.processing":
      return { ...base, type: "payment_processing", ref: str(o.id) ?? "", amountCents: null, failure: null };
    case "refund.created":
    case "refund.updated": {
      const status = str(o.status);
      if (status === "succeeded") return { ...base, type: "refund_succeeded", ref: str(o.id) ?? "", paymentId: null, amountCents: null, failure: null };
      if (status === "failed" || status === "canceled") return { ...base, type: "refund_failed", ref: str(o.id) ?? "", paymentId: null, amountCents: null, failure: str(o.failure_reason) ?? status };
      return { ignored: true, type: e.type }; // pending: wait for the final state
    }
    case "refund.failed":
      return { ...base, type: "refund_failed", ref: str(o.id) ?? "", paymentId: null, amountCents: null, failure: str(o.failure_reason) ?? "failed" };
    default:
      return { ignored: true, type: e.type };
  }
}
