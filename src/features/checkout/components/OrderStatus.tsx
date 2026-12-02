"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Money } from "@/components/shared/Money";
import { StatusBadge } from "@/components/shared/StatusBadge";
import { formatEventWhen } from "@/lib/domain/dates";
import { FAILURE_COPY } from "@/lib/payments/test-cards";
import { cn } from "@/lib/utils";
import { Countdown } from "./Countdown";
import { PaymentForm } from "./PaymentForm";

export interface OrderView {
  order: { id: string; status: string; subtotal_cents: number; fee_cents: number; total_cents: number; paid_at: string | null };
  event: { slug: string; title: string; starts_at: string; ends_at: string; status?: string };
  items: Array<{ tier: string; quantity: number; unit_price_cents: number; unit_fee_cents: number }>;
  payment: { id: string; status: string; attempt_no: number; failure_code: string | null } | null;
  tickets: Array<{ id: string; code: string; status: string; tier: string; seq: number }>;
  refund: { status: string; amount_cents: number; reason: string } | null;
  ui_state: UiState;
  pay_until: string;
  server_now: string;
}

export type UiState =
  | "awaiting_payment" | "confirming" | "payment_failed" | "paid" | "late_confirmed"
  | "refund_in_progress" | "refunded" | "partially_refunded" | "expired" | "abandoned" | "event_cancelled";

/** States that can still change by themselves: only these are polled. */
const LIVE: UiState[] = ["confirming", "refund_in_progress", "event_cancelled"];
/** "refund_in_progress" is polled slowly: a refund takes a while and needs no spinner. */
const settled = (s: UiState) => !LIVE.includes(s);

/** The copy for each state (plan 21.5 endpoint 7). One heading, one sentence. */
const COPY: Record<UiState, { title: string; body: string }> = {
  awaiting_payment: { title: "Complete your payment", body: "Your tickets are held while you pay." },
  confirming: { title: "Confirming your payment…", body: "This usually takes a few seconds. You can leave this page; your tickets will be here when it finishes." },
  payment_failed: { title: "Payment failed", body: "Nothing was charged. Try another card; your tickets are still held." },
  paid: { title: "You're in.", body: "Your tickets are ready." },
  late_confirmed: { title: "You're in.", body: "Your payment arrived late, but we secured your seats." },
  refund_in_progress: { title: "We are refunding you", body: "Your payment arrived after the hold expired. We could not secure your seats and will refund you." },
  refunded: { title: "Refunded", body: "Your payment has been returned." },
  partially_refunded: { title: "Partly refunded", body: "Some of your tickets were refunded; the rest are still valid." },
  expired: { title: "This checkout expired", body: "The tickets went back on sale. Nothing was charged." },
  abandoned: { title: "This checkout was cancelled", body: "The tickets were given back. Nothing was charged." },
  event_cancelled: { title: "This event was cancelled", body: "The organizer cancelled the event. Your tickets no longer work, and we are refunding you in full." },
};

/** A refund for a cancelled event reads differently from a refund for a missed payment window, even after the refund has finished. */
const copyFor = (state: UiState, eventStatus?: string) =>
  state === "refunded" && eventStatus === "cancelled" ? { title: "Refunded: the event was cancelled", body: "The organizer cancelled the event. Your payment has been returned in full." } : COPY[state];

function CheckDraw() {
  // the check draws in once (250 ms); `motion-reduce` shows it fully drawn without animating
  return (
    <svg aria-hidden viewBox="0 0 48 48" className="size-14 text-success">
      <circle cx="24" cy="24" r="22" fill="none" stroke="currentColor" strokeWidth="2" opacity="0.25" />
      <path d="M13 25l8 8 14-17" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" pathLength={1}
        className="[stroke-dasharray:1] [stroke-dashoffset:0] motion-safe:animate-[draw_250ms_ease-out_both]" />
    </svg>
  );
}

export function OrderStatus({ initial }: { initial: OrderView }) {
  const router = useRouter();
  const [view, setView] = useState(initial);
  const [lost, setLost] = useState(false);
  const started = useRef(0);
  const state = view.ui_state;

  const refresh = useCallback(async () => {
    try {
      const res = await fetch(`/api/orders/${initial.order.id}`, { cache: "no-store" });
      if (res.status === 401) { router.push(`/login?next=${encodeURIComponent(`/account/orders/${initial.order.id}`)}`); return; }
      if (!res.ok) { setLost(true); return; }
      setView((await res.json()) as OrderView);
      setLost(false);
    } catch {
      setLost(true); // a dropped connection: keep what is on screen and keep trying
    }
  }, [initial.order.id, router]);

  // Poll every 2 s for the first minute, then every 5 s. Paused while the tab is hidden.
  useEffect(() => {
    if (settled(state)) return;
    started.current ||= Date.now();
    let id: number;
    const loop = () => {
      const every = Date.now() - started.current < 60_000 ? 2000 : 5000;
      id = window.setTimeout(async () => { if (!document.hidden) await refresh(); loop(); }, every);
    };
    loop();
    const onVisible = () => { if (!document.hidden) void refresh(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { window.clearTimeout(id); document.removeEventListener("visibilitychange", onVisible); };
  }, [state, refresh]);

  const copy = copyFor(state, view.event.status);
  const good = state === "paid" || state === "late_confirmed";
  const eventHref = `/events/${view.event.slug}`;
  const failure = view.payment?.failure_code ? (FAILURE_COPY[view.payment.failure_code] ?? "The payment did not go through.") : null;

  return (
    <div className="grid gap-10 lg:grid-cols-[1fr_22rem]">
      <section aria-labelledby="status-h">
        <div className="flex items-center gap-4">
          {good ? <CheckDraw /> : null}
          <div>
            <p className="mb-1"><StatusBadge status={view.order.status} /></p>
            <h1 id="status-h" className="text-3xl">{copy.title}</h1>
          </div>
        </div>
        {/* one polite announcement whenever the state changes */}
        <p role="status" className="mt-3 max-w-xl text-text-secondary">{copy.body}</p>
        {lost ? <p className="mt-2 text-sm font-medium text-warning">Connection lost. We will keep trying.</p> : null}

        {state === "confirming" ? (
          <div className="mt-6 flex items-center gap-3" aria-hidden>
            <span className="size-5 animate-spin rounded-full border-2 border-sand border-t-ink motion-reduce:animate-none" />
            <span className="text-sm text-text-secondary">Waiting for the bank…</span>
          </div>
        ) : null}

        {state === "payment_failed" && view.payment ? (
          <div className="mt-6 max-w-md space-y-4">
            {failure ? <p role="alert" className="font-medium text-danger">{failure}</p> : null}
            <Countdown expiresAt={view.pay_until} serverNow={view.server_now} />
            <PaymentForm
              prepare={{ kind: "new_attempt", orderId: view.order.id, attemptNo: view.payment.attempt_no + 1 }}
              totalCents={view.order.total_cents}
              expiredHref={eventHref}
              onSubmitted={() => void refresh()}
            />
          </div>
        ) : null}

        {state === "awaiting_payment" && view.payment ? (
          <div className="mt-6 max-w-md space-y-4">
            <Countdown expiresAt={view.pay_until} serverNow={view.server_now} onExpire={() => void refresh()} />
            <PaymentForm
              prepare={{ kind: "existing", orderId: view.order.id, paymentId: view.payment.id }}
              totalCents={view.order.total_cents}
              expiredHref={eventHref}
              onSubmitted={() => void refresh()}
            />
          </div>
        ) : null}

        {good ? (
          <div className="mt-8">
            <h2 className="text-xl">Your tickets</h2>
            <ul className="mt-3 divide-y divide-sand rounded-md border border-sand bg-surface">
              {view.tickets.map((t) => (
                <li key={t.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  <span>
                    <span className="font-medium">{t.tier}</span>
                    <span className="tabular ml-3 text-sm text-text-secondary">{t.code}</span>
                  </span>
                  <Link href={`/account/tickets/${t.id}`} className="min-h-11 content-center font-medium underline underline-offset-4">Open ticket</Link>
                </li>
              ))}
            </ul>
            <Link href="/account/tickets" className="mt-5 inline-flex min-h-11 items-center rounded-sm bg-terracotta px-4 font-medium text-on-primary hover:brightness-95">
              Open your tickets
            </Link>
          </div>
        ) : null}

        {state === "refund_in_progress" || state === "refunded" || state === "event_cancelled" ? (
          <p className="mt-6 text-sm text-text-secondary">
            {view.refund ? <>Refund of <Money cents={view.refund.amount_cents} />: {view.refund.status === "succeeded" ? "sent" : "on its way"}.</> : null}
          </p>
        ) : null}

        {(state === "expired" || state === "abandoned" || state === "refunded" || state === "refund_in_progress") && view.event.status !== "cancelled" ? (
          <Link href={eventHref} className="mt-6 inline-flex min-h-11 items-center rounded-sm border border-control px-4 font-medium hover:bg-sand">
            Choose tickets again
          </Link>
        ) : null}
      </section>

      <aside aria-labelledby="order-h">
        <div className={cn("rounded-md border bg-surface p-5", good ? "border-success" : "border-sand")}>
          <h2 id="order-h" className="text-xl">Order</h2>
          <p className="mt-3 font-display text-lg font-medium leading-snug">{view.event.title}</p>
          <p className="text-sm text-text-secondary">{formatEventWhen(view.event.starts_at, view.event.ends_at, new Date(view.server_now))}</p>
          <dl className="mt-4 space-y-2 border-t border-sand pt-4 text-sm">
            {view.items.map((i) => (
              <div key={i.tier} className="flex justify-between gap-3"><dt>{i.quantity} × {i.tier}</dt><dd><Money cents={i.unit_price_cents * i.quantity} /></dd></div>
            ))}
            <div className="flex justify-between gap-3"><dt>Service fees</dt><dd><Money cents={view.order.fee_cents} /></dd></div>
            <div className="flex justify-between gap-3 border-t border-sand pt-3 text-lg font-semibold"><dt>Total</dt><dd><Money cents={view.order.total_cents} /></dd></div>
          </dl>
          <p className="tabular mt-3 text-xs text-text-secondary">Order {view.order.id.slice(0, 8)}</p>
        </div>
      </aside>
    </div>
  );
}
