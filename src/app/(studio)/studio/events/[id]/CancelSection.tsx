import { Money } from "@/components/shared/Money";
import { CancelEvent } from "@/features/studio/components/CancelEvent";
import { getCancelPreview, getRefundProgress } from "@/lib/studio/cancel";

/**
 * Cancelling an event and following the refunds (should-have S5). A live event gets a danger zone with the real numbers (writers only);
 * a cancelled one gets how far the refunds have got, and a warning if any refund needs a person. Only rendered when the flag is on.
 */
export async function CancelSection({ userId, eventId, title, status, canWrite }: { userId: string; eventId: string; title: string; status: string; canWrite: boolean }) {
  if (status === "cancelled") {
    const p = await getRefundProgress(userId, eventId);
    return (
      <section aria-labelledby="cancelled-h" className="max-w-2xl rounded-md border border-danger bg-studio-panel p-4 text-sm">
        <h2 id="cancelled-h" className="text-base font-semibold">This event was cancelled</h2>
        {p.total === 0 ? <p className="mt-2">There were no paid orders, so nothing needed to be refunded.</p> : (
          <>
            <p className="mt-2"><strong className="tabular">{p.sent}</strong> of <strong className="tabular">{p.total}</strong> refunds sent (<Money cents={p.refunded_cents} /> of <Money cents={p.total_cents} />).</p>
            <div className="mt-2 h-2 rounded-pill bg-studio-bg" role="progressbar" aria-label="Refunds sent" aria-valuemin={0} aria-valuemax={p.total} aria-valuenow={p.sent}>
              <div className="h-2 rounded-pill bg-terracotta" style={{ width: `${(p.sent / p.total) * 100}%` }} />
            </div>
            {p.waiting > 0 ? <p className="mt-2 text-text-secondary">{p.waiting} {p.waiting === 1 ? "refund is" : "refunds are"} waiting to be sent. They are retried automatically.</p> : null}
            {p.needs_manual > 0 ? <p role="alert" className="mt-2 font-medium text-danger">{p.needs_manual} {p.needs_manual === 1 ? "refund needs" : "refunds need"} manual handling: the payment provider could not complete {p.needs_manual === 1 ? "it" : "them"}.</p> : null}
          </>
        )}
      </section>
    );
  }
  if (status !== "published" || !canWrite) return null;
  const c = await getCancelPreview(userId, eventId);
  return (
    <section aria-labelledby="danger-h" className="max-w-2xl rounded-md border border-danger bg-studio-panel p-4 text-sm">
      <h2 id="danger-h" className="text-base font-semibold">Cancel this event</h2>
      <p className="mt-2 text-text-secondary">If the event cannot go ahead, cancelling tells buyers, stops every ticket at the door and refunds every paid order in full.</p>
      <p className="mt-2">Right now that would refund <strong className="tabular">{c.orders}</strong> {c.orders === 1 ? "order" : "orders"}, <Money cents={c.refund_cents} /> in total.</p>
      <div className="mt-3">
        <CancelEvent eventId={eventId} title={title} version={c.version} numbers={{ orders: c.orders, tickets: c.tickets, used: c.used, refundCents: c.refund_cents, holds: c.holds }} />
      </div>
    </section>
  );
}
