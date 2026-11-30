import { describe, expect, it } from "vitest";
import { normalizeStripeEvent, type StripeLikeEvent } from "@/lib/payments/events";

/** A provider event becomes exactly one set of apply_payment_event arguments, or is deliberately ignored. */
const ev = (type: string, object: Record<string, unknown>, id = "evt_1"): StripeLikeEvent => ({ id, type, data: { object } });
const PID = "11111111-2222-4333-8444-555555555555";

describe("payments", () => {
  it("success carries the amount actually received, the intent id and our payment id", () => {
    expect(normalizeStripeEvent(ev("payment_intent.succeeded", { id: "pi_1", amount: 2952, amount_received: 2952, metadata: { payment_id: PID } }))).toMatchObject({
      type: "payment_succeeded", ref: "pi_1", amountCents: 2952, paymentId: PID, eventId: "evt_1", provider: "stripe", failure: null,
    });
  });
  it("prefers amount_received over amount (a partial capture is what matters)", () => {
    expect(normalizeStripeEvent(ev("payment_intent.succeeded", { id: "pi_1", amount: 2952, amount_received: 1000 }))).toMatchObject({ amountCents: 1000 });
    expect(normalizeStripeEvent(ev("payment_intent.succeeded", { id: "pi_1", amount: 2952 }))).toMatchObject({ amountCents: 2952 });
  });
  it("a failure carries the reason code, defaulting to 'failed'", () => {
    expect(normalizeStripeEvent(ev("payment_intent.payment_failed", { id: "pi_2", last_payment_error: { code: "card_declined" } }))).toMatchObject({ type: "payment_failed", failure: "card_declined", amountCents: null });
    expect(normalizeStripeEvent(ev("payment_intent.payment_failed", { id: "pi_2" }))).toMatchObject({ failure: "failed" });
  });
  it("cancelled and processing", () => {
    expect(normalizeStripeEvent(ev("payment_intent.canceled", { id: "pi_3" }))).toMatchObject({ type: "payment_canceled", failure: "canceled" });
    expect(normalizeStripeEvent(ev("payment_intent.processing", { id: "pi_4" }))).toMatchObject({ type: "payment_processing" });
  });
  it("metadata that is not one of our UUIDs is ignored, never passed on to the database as an id", () => {
    for (const bad of ["not-a-uuid", "'; drop table payments; --", "", 42, null, undefined]) {
      expect(normalizeStripeEvent(ev("payment_intent.succeeded", { id: "pi_5", amount: 1, metadata: { payment_id: bad } }))).toMatchObject({ paymentId: null });
    }
  });
});

describe("refunds", () => {
  it("only a FINISHED refund changes anything: succeeded, failed or cancelled", () => {
    expect(normalizeStripeEvent(ev("refund.updated", { id: "re_1", status: "succeeded" }))).toMatchObject({ type: "refund_succeeded", ref: "re_1", paymentId: null });
    expect(normalizeStripeEvent(ev("refund.updated", { id: "re_1", status: "failed", failure_reason: "lost_or_stolen_card" }))).toMatchObject({ type: "refund_failed", failure: "lost_or_stolen_card" });
    expect(normalizeStripeEvent(ev("refund.created", { id: "re_1", status: "canceled" }))).toMatchObject({ type: "refund_failed", failure: "canceled" });
    expect(normalizeStripeEvent(ev("refund.failed", { id: "re_1" }))).toMatchObject({ type: "refund_failed" });
  });
  it("a pending refund is ignored (we wait for the final state)", () => {
    expect(normalizeStripeEvent(ev("refund.updated", { id: "re_1", status: "pending" }))).toEqual({ ignored: true, type: "refund.updated" });
  });
});

describe("everything else is acknowledged and ignored, never an error", () => {
  it.each(["charge.refunded", "customer.created", "payment_intent.created", "payment_intent.amount_capturable_updated", "some.future.event", ""])("%s", (t) => {
    expect(normalizeStripeEvent(ev(t, { id: "x" }))).toEqual({ ignored: true, type: t });
  });
});
