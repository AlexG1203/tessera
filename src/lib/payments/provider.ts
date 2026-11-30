import "server-only";
import { getEnv } from "@/lib/config/env";
import { createStripeProvider } from "./stripe";

/**
 * What the checkout needs from a payment provider. The mock and Stripe both satisfy it, so the routes never know which
 * one is running. Amounts are integer cents and are ALWAYS read from our own order row, never from the client.
 */
export interface CreatePaymentInput {
  paymentId: string;
  orderId: string;
  amountCents: number;
  currency: "EUR";
  /** stable per payment: a retry of the same call returns the same provider object */
  idempotencyKey: string;
  metadata: { payment_id: string; order_id: string; user_id: string; event_id: string };
}

/** What the browser needs to complete payment. `mock` posts to our own endpoint; `stripe` hands the secret to Stripe.js. */
export type ClientAction =
  | { kind: "mock"; payment_id: string; confirm_url: string }
  | { kind: "stripe"; client_secret: string; publishable_key: string };

export interface PaymentProvider {
  readonly name: "mock" | "stripe";
  /** Create (or find, by idempotency key) the provider-side payment. Returns its reference. */
  createPayment(input: CreatePaymentInput): Promise<{ providerRef: string }>;
  /** The browser-side instructions for an existing payment. For Stripe the secret is re-fetched, never stored. */
  clientActionFor(payment: { id: string; provider_ref: string }): Promise<ClientAction>;
  /** Best effort: stop an old attempt so it cannot succeed later. */
  cancelPayment(providerRef: string): Promise<void>;
  /** Return money for a payment. Never throws: a failure is a result, so one bad refund cannot stop the rest of a batch. */
  refund(input: { paymentRef: string; amountCents: number; idempotencyKey: string }): Promise<{ ok: true; providerRef: string; pending: boolean } | { ok: false; error: string }>;
}

class MockProvider implements PaymentProvider {
  readonly name = "mock" as const;
  async createPayment(input: CreatePaymentInput) {
    // Deterministic from our idempotency key, so a retried call gives the same reference (like Stripe's idempotency).
    return { providerRef: `mock_pi_${input.idempotencyKey.replace(/[^A-Za-z0-9]/g, "").slice(0, 40)}` };
  }
  async clientActionFor(payment: { id: string }): Promise<ClientAction> {
    return { kind: "mock", payment_id: payment.id, confirm_url: "/api/mock/pay" };
  }
  async cancelPayment() {
    /* nothing to cancel: the mock only acts when asked */
  }
  async refund(input: { paymentRef: string; amountCents: number; idempotencyKey: string }) {
    // deterministic from the idempotency key, like a real provider: asking twice returns the same refund
    return { ok: true as const, providerRef: `mock_re_${input.idempotencyKey.replace(/[^A-Za-z0-9]/g, "").slice(0, 40)}`, pending: false };
  }
}

let cached: PaymentProvider | undefined;

export function getPaymentProvider(): PaymentProvider {
  if (cached) return cached;
  const env = getEnv();
  if (env.PAYMENT_PROVIDER === "mock") {
    // Belt and braces: env.ts already refuses this combination, and this keeps the guarantee even if it is bypassed.
    if (env.APP_ENV === "production") throw new Error("The mock payment provider cannot run in production.");
    cached = new MockProvider();
    return cached;
  }
  // env.ts has already refused stripe mode without all three keys
  cached = createStripeProvider(env.STRIPE_SECRET_KEY!, env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY!);
  return cached;
}
