import { describe, expect, it, vi } from "vitest";
import { StripeProvider, type StripeClientLike } from "@/lib/payments/stripe";

/**
 * The Stripe adapter against a STUB client. This proves our side of the contract: where the amount comes from, that every create
 * call is idempotent, that the client secret is fetched fresh, and how a refund's status is read. It does NOT prove that Stripe
 * accepts these calls: that needs a real test-mode key and is the manual checklist item.
 */
function stub(over: Partial<{ createIntent: StripeClientLike["paymentIntents"]["create"]; retrieve: StripeClientLike["paymentIntents"]["retrieve"]; cancel: StripeClientLike["paymentIntents"]["cancel"]; refund: StripeClientLike["refunds"]["create"] }> = {}) {
  const calls = { intents: [] as unknown[], refunds: [] as unknown[] };
  const client: StripeClientLike = {
    paymentIntents: {
      create: over.createIntent ?? (async (params, options) => { calls.intents.push({ params, options }); return { id: "pi_123", client_secret: "pi_123_secret_abc" }; }),
      retrieve: over.retrieve ?? (async (id) => ({ id, client_secret: `${id}_secret_fresh`, status: "requires_payment_method" })),
      cancel: over.cancel ?? (async () => ({})),
    },
    refunds: { create: over.refund ?? (async (params, options) => { calls.refunds.push({ params, options }); return { id: "re_1", status: "succeeded" }; }) },
  };
  return { provider: new StripeProvider(client, "pk_test_publishable"), calls };
}
const INPUT = { paymentId: "p1", orderId: "o1", amountCents: 2952, currency: "EUR" as const, idempotencyKey: "pi:p1", metadata: { payment_id: "p1", order_id: "o1", user_id: "u1", event_id: "e1" } };

describe("createPayment", () => {
  it("charges the amount from OUR row, in lower-case currency, with our ids as metadata, and an idempotency key", async () => {
    const { provider, calls } = stub();
    expect(await provider.createPayment(INPUT)).toEqual({ providerRef: "pi_123" });
    expect(calls.intents[0]).toEqual({
      params: { amount: 2952, currency: "eur", automatic_payment_methods: { enabled: true }, metadata: INPUT.metadata },
      options: { idempotencyKey: "pi:p1" },
    });
  });
  it("the same call twice sends the same idempotency key (a retry can never make a second payment)", async () => {
    const { provider, calls } = stub();
    await provider.createPayment(INPUT);
    await provider.createPayment(INPUT);
    const keys = (calls.intents as Array<{ options: { idempotencyKey: string } }>).map((c) => c.options.idempotencyKey);
    expect(new Set(keys).size).toBe(1);
  });
  it("a Stripe failure is thrown to the caller, which turns it into a 502 and keeps the order pending", async () => {
    const { provider } = stub({ createIntent: async () => { throw new Error("Stripe is down"); } });
    await expect(provider.createPayment(INPUT)).rejects.toThrow("Stripe is down");
  });
});

describe("clientActionFor", () => {
  it("fetches the secret FRESH from Stripe each time and pairs it with the publishable key", async () => {
    const retrieve = vi.fn(async (id: string) => ({ id, client_secret: `${id}_secret_${Math.random()}`, status: "requires_payment_method" }));
    const { provider } = stub({ retrieve });
    const a = await provider.clientActionFor({ id: "p1", provider_ref: "pi_9" });
    const b = await provider.clientActionFor({ id: "p1", provider_ref: "pi_9" });
    expect(a).toMatchObject({ kind: "stripe", publishable_key: "pk_test_publishable" });
    expect(retrieve).toHaveBeenCalledTimes(2);
    expect((a as { client_secret: string }).client_secret).not.toBe((b as { client_secret: string }).client_secret);
  });
  it("an intent with no secret (already settled) is an error, never an empty secret handed to the browser", async () => {
    const { provider } = stub({ retrieve: async (id) => ({ id, client_secret: null, status: "succeeded" }) });
    await expect(provider.clientActionFor({ id: "p1", provider_ref: "pi_9" })).rejects.toThrow(/no client secret/);
  });
});

describe("cancelPayment", () => {
  it("cancels, and an intent that cannot be cancelled is not an error", async () => {
    const cancel = vi.fn(async () => { throw new Error("already succeeded"); });
    const { provider } = stub({ cancel });
    await expect(provider.cancelPayment("pi_1")).resolves.toBeUndefined();
    expect(cancel).toHaveBeenCalledWith("pi_1");
  });
});

describe("refund", () => {
  const ask = { paymentRef: "pi_123", amountCents: 2952, idempotencyKey: "refund:r1" };
  it("refunds the payment for the stored amount with a stable key", async () => {
    const { provider, calls } = stub();
    expect(await provider.refund(ask)).toEqual({ ok: true, providerRef: "re_1", pending: false });
    expect(calls.refunds[0]).toEqual({ params: { payment_intent: "pi_123", amount: 2952, reason: "requested_by_customer" }, options: { idempotencyKey: "refund:r1" } });
  });
  it.each([["pending", true], ["requires_action", true], ["succeeded", false]])("status %s is accepted, pending=%s", async (status, pending) => {
    const { provider } = stub({ refund: async () => ({ id: "re_2", status }) });
    expect(await provider.refund(ask)).toEqual({ ok: true, providerRef: "re_2", pending });
  });
  it.each(["failed", "canceled"])("status %s is a failure with Stripe's reason", async (status) => {
    const { provider } = stub({ refund: async () => ({ id: "re_3", status, failure_reason: "expired_or_canceled_card" }) });
    expect(await provider.refund(ask)).toEqual({ ok: false, error: "expired_or_canceled_card" });
  });
  it("a thrown error is returned as a failure and never escapes (one bad refund must not stop the batch)", async () => {
    const { provider } = stub({ refund: async () => { throw new Error("network down"); } });
    expect(await provider.refund(ask)).toEqual({ ok: false, error: "network down" });
  });
  it("a very long error message is cut, so it cannot flood the database", async () => {
    const { provider } = stub({ refund: async () => { throw new Error("x".repeat(5000)); } });
    const r = await provider.refund(ask);
    expect(r.ok).toBe(false);
    expect((r as { error: string }).error).toHaveLength(200);
  });
});
