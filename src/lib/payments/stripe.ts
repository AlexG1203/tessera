import "server-only";
import Stripe from "stripe";
import type { ClientAction, CreatePaymentInput, PaymentProvider } from "./provider";

/** The slice of the Stripe SDK this adapter uses, so a test can supply a stub and never touch the network. */
export interface StripeClientLike {
  paymentIntents: {
    create(params: { amount: number; currency: string; automatic_payment_methods: { enabled: boolean }; metadata: Record<string, string> }, options: { idempotencyKey: string }): Promise<{ id: string; client_secret: string | null }>;
    retrieve(id: string): Promise<{ id: string; client_secret: string | null; status: string }>;
    cancel(id: string): Promise<unknown>;
  };
  refunds: {
    create(params: { payment_intent: string; amount: number; reason?: "requested_by_customer" | "duplicate" }, options: { idempotencyKey: string }): Promise<{ id: string; status: string | null; failure_reason?: string | null }>;
  };
}

/**
 * Stripe behind the same interface as the mock. Two rules shape it:
 *  - the AMOUNT always comes from our own payment row (the caller passes it from the database), never from the browser;
 *  - every create call carries an idempotency key derived from our own ids, so a retry after a network error returns the same
 *    PaymentIntent or Refund instead of making a second one.
 * The client secret is never stored: it is fetched again from Stripe whenever the browser needs it.
 */
export class StripeProvider implements PaymentProvider {
  readonly name = "stripe" as const;
  constructor(private readonly stripe: StripeClientLike, private readonly publishableKey: string) {}

  async createPayment(input: CreatePaymentInput) {
    const pi = await this.stripe.paymentIntents.create(
      { amount: input.amountCents, currency: input.currency.toLowerCase(), automatic_payment_methods: { enabled: true }, metadata: input.metadata },
      { idempotencyKey: input.idempotencyKey },
    );
    return { providerRef: pi.id };
  }

  async clientActionFor(payment: { id: string; provider_ref: string }): Promise<ClientAction> {
    const pi = await this.stripe.paymentIntents.retrieve(payment.provider_ref);
    if (!pi.client_secret) throw new Error("the payment has no client secret (it may already be settled)");
    return { kind: "stripe", client_secret: pi.client_secret, publishable_key: this.publishableKey };
  }

  async cancelPayment(providerRef: string) {
    // best effort: an intent that already succeeded or was cancelled just refuses, and that is fine
    try { await this.stripe.paymentIntents.cancel(providerRef); } catch { /* nothing to cancel */ }
  }

  async refund(input: { paymentRef: string; amountCents: number; idempotencyKey: string }) {
    try {
      const r = await this.stripe.refunds.create({ payment_intent: input.paymentRef, amount: input.amountCents, reason: "requested_by_customer" }, { idempotencyKey: input.idempotencyKey });
      if (r.status === "failed" || r.status === "canceled") return { ok: false as const, error: r.failure_reason ?? r.status };
      // `pending` means Stripe has accepted it and will confirm by webhook; `succeeded` is final now
      return { ok: true as const, providerRef: r.id, pending: r.status !== "succeeded" };
    } catch (e) {
      return { ok: false as const, error: e instanceof Error ? e.message.slice(0, 200) : "stripe error" };
    }
  }
}

export function createStripeProvider(secretKey: string, publishableKey: string): StripeProvider {
  // maxNetworkRetries lets the SDK retry safely: every create call is idempotent
  return new StripeProvider(new Stripe(secretKey, { maxNetworkRetries: 2, timeout: 10_000 }) as unknown as StripeClientLike, publishableKey);
}
