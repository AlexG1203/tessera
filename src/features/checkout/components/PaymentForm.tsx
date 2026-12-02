"use client";

import { useRef, useState } from "react";
import { Money } from "@/components/shared/Money";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { rememberedRef } from "@/features/event/components/RefCapture";
import { cardProblem, groupCard, normalizeCard, TEST_CARDS } from "@/lib/payments/test-cards";

/** What this form must do BEFORE it can take the card. */
export type Prepare =
  | { kind: "create_order"; holdId: string }                         // checkout: the order does not exist yet
  | { kind: "seat_order"; planId: string; seatId: string }           // a Crew Plan seat: one order per seat, created by the seat endpoint
  | { kind: "existing"; orderId: string; paymentId: string }          // the order page: pay the open attempt
  | { kind: "new_attempt"; orderId: string; attemptNo: number };      // after a failure: another attempt on the same order

/** The parts of an API reply this form reads. Everything is optional: a failure body has no order, a success body no error. */
interface ApiBody {
  client?: { kind: "mock" | "stripe" };
  order?: { id: string };
  payment?: { id: string };
  error?: { code?: string; message?: string; fields?: Record<string, string>; details?: { detail?: string } };
}
interface Reply { ok: boolean; status: number; body: ApiBody | null }

async function call(url: string, body: unknown, key?: string): Promise<Reply> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...(key ? { "idempotency-key": key } : {}) },
    body: JSON.stringify(body),
  });
  return { ok: res.ok, status: res.status, body: await res.json().catch(() => null) };
}

/**
 * One idempotency key per user intent, kept in sessionStorage so a refresh, the back button or a double click reuses it
 * (and so can never create a second order). If storage is unavailable the in-memory copy still covers a double click.
 */
function stableKey(name: string, memory: Map<string, string>): string {
  const full = `tessera:idem:${name}`;
  try {
    const kept = window.sessionStorage.getItem(full);
    if (kept) return kept;
  } catch { /* storage blocked: fall through to memory */ }
  const made = memory.get(full) ?? `k${crypto.randomUUID().replace(/-/g, "")}`;
  memory.set(full, made);
  try { window.sessionStorage.setItem(full, made); } catch { /* ignore */ }
  return made;
}

const SAYS: Record<string, string> = {
  hold_expired: "Your hold expired before we could take the payment. Choose your tickets again.",
  sold_out: "Those tickets are no longer available.",
  tier_off_sale: "This ticket type is no longer on sale.",
  payment_in_progress: "A payment is already in progress. Give it a moment.",
  already_paid: "This order is already paid.",
  order_not_pending: "This order can no longer be paid.",
  promo_unknown: "We do not know that code for this event.",
  promo_inactive: "That code is not active.",
  promo_not_started: "That code is not valid yet.",
  promo_expired: "That code has expired.",
  promo_limit_reached: "That code has been fully used. Remove it to pay the full price.",
};

/**
 * Card entry and the payment sequence (plan 21.5): [create order | new attempt] -> begin-payment -> confirm.
 * begin-payment protects the held tickets for the duration of the payment, so the card number is checked BEFORE it:
 * a typo must not lock the tickets. The result is never decided here: the form hands over to the order page, which
 * shows what the server says happened.
 */
export function PaymentForm({ prepare, totalCents, expiredHref, onSubmitted, promo }: {
  prepare: Prepare;
  totalCents: number;
  /** where "choose your tickets again" goes */
  expiredHref: string;
  /** called with the order id once the payment has been handed to the provider */
  onSubmitted: (orderId: string) => void;
  /** a promo code the buyer applied (should-have S1); the server prices it again when the order is created */
  promo?: string;
}) {
  const [card, setCard] = useState("");
  const [fieldError, setFieldError] = useState<string | undefined>();
  const [message, setMessage] = useState<{ text: string; expired?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const memory = useRef(new Map<string, string>());
  const live = useRef<HTMLParagraphElement>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    const problem = cardProblem(card);
    if (problem) { setFieldError(problem); return; }
    setFieldError(undefined);
    setMessage(null);
    setBusy(true);
    try {
      let orderId: string;
      let paymentId: string;
      let kindFromServer: "mock" | "stripe" | undefined;

      if (prepare.kind === "create_order") {
        const r = await call("/api/orders", { hold_id: prepare.holdId, ...(promo ? { promo } : {}), ...(rememberedRef() ? { source: rememberedRef() } : {}) }, stableKey(`order:${prepare.holdId}${promo ? `:${promo.toLowerCase()}` : ""}`, memory.current));
        if (!r.ok) {
          // the hold already became an order (refresh mid checkout): carry on with that order
          if (r.body?.error?.code === "order_exists_for_hold" && r.body.error.details?.detail) { onSubmitted(String(r.body.error.details.detail)); return; }
          return fail(r);
        }
        if (!r.body?.order || !r.body.payment) return fail(r);
        orderId = r.body.order.id;
        paymentId = r.body.payment.id;
        kindFromServer = r.body.client?.kind;
      } else if (prepare.kind === "seat_order") {
        const r = await call(`/api/plans/${prepare.planId}/seats/${prepare.seatId}/orders`, {}, stableKey(`seat:${prepare.seatId}`, memory.current));
        if (!r.ok || !r.body?.order || !r.body.payment) return fail(r);
        orderId = r.body.order.id;
        paymentId = r.body.payment.id;
        kindFromServer = r.body.client?.kind;
      } else if (prepare.kind === "new_attempt") {
        const r = await call(`/api/orders/${prepare.orderId}/attempts`, {}, stableKey(`attempt:${prepare.orderId}:${prepare.attemptNo}`, memory.current));
        if (!r.ok || !r.body?.payment) return fail(r);
        orderId = prepare.orderId;
        paymentId = r.body.payment.id;
        kindFromServer = r.body.client?.kind;
      } else {
        orderId = prepare.orderId;
        paymentId = prepare.paymentId;
      }

      // The card form here is the TEST-card form of the mock provider. A Stripe payment needs Stripe.js, which this build does not
      // ship, and posting to the mock endpoint would only fail confusingly, so say so plainly and do NOT start a payment.
      if (kindFromServer === "stripe") { setMessage({ text: "Card payments through Stripe are not enabled in this build. Use the demo (mock) payments." }); return; }

      const begun = await call(`/api/orders/${orderId}/begin-payment`, { payment_id: paymentId });
      if (!begun.ok) return fail(begun); // the contract: if this fails, do NOT confirm

      const paid = await call("/api/mock/pay", { payment_id: paymentId, card: normalizeCard(card) });
      if (!paid.ok) return fail(paid);
      onSubmitted(orderId);
    } catch {
      setMessage({ text: "We could not reach the server. Check your connection and try again." });
    } finally {
      setBusy(false);
      live.current?.focus();
    }
  }

  function fail(r: Reply) {
    const code: string | undefined = r.body?.error?.code;
    if (r.status === 401) { setMessage({ text: "Your session ended. Sign in again to finish paying." }); return; }
    if (code === "invalid_request" && r.body?.error?.fields?.card) { setFieldError(r.body.error.fields.card); return; }
    setMessage({ text: (code && SAYS[code]) ?? r.body?.error?.message ?? "That did not work. Try again.", expired: code === "hold_expired" || code === "sold_out" });
  }

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <Field
        name="card"
        label="Test card number"
        inputMode="numeric"
        autoComplete="off"
        placeholder="4242 4242 4242 4242"
        value={card}
        onChange={(e) => { setCard(groupCard(e.target.value)); setFieldError(undefined); }}
        error={fieldError}
        hint="Prototype: no real card is ever charged."
        disabled={busy}
      />
      <details className="rounded-md border border-sand bg-surface px-3 py-2 text-sm">
        <summary className="min-h-9 cursor-pointer content-center font-medium">Test cards</summary>
        <ul className="mt-2 space-y-1">
          {Object.entries(TEST_CARDS).map(([num, c]) => (
            <li key={num} className="flex items-center justify-between gap-3">
              <span><span className="tabular">{groupCard(num)}</span> <span className="text-text-secondary">{c.label}</span></span>
              <button type="button" onClick={() => { setCard(groupCard(num)); setFieldError(undefined); }} className="min-h-9 px-2 font-medium underline underline-offset-4">Use</button>
            </li>
          ))}
        </ul>
      </details>
      <Button type="submit" className="w-full" disabled={busy} aria-busy={busy}>
        {busy ? "Processing…" : <span>Pay <Money cents={totalCents} /></span>}
      </Button>
      <p ref={live} tabIndex={-1} role="status" className="text-sm outline-none">
        {message ? (
          <span className="font-medium text-danger">
            {message.text}{" "}
            {message.expired ? <a href={expiredHref} className="underline underline-offset-4">Choose tickets again</a> : null}
          </span>
        ) : null}
      </p>
    </form>
  );
}
