"use client";

import { useRouter } from "next/navigation";
import { useId, useRef, useState } from "react";
import { Money } from "@/components/shared/Money";
import { Button } from "@/components/ui/button";

export interface CancelNumbers { orders: number; tickets: number; used: number; refundCents: number; holds: number }

/**
 * Cancel an event (should-have S5, owner and manager only). A native modal dialog, so focus stays inside it and Escape closes it. It says exactly
 * what will happen in numbers, and the Cancel button stays off until the event's name is typed: this moves real money and cannot be undone.
 */
export function CancelEvent({ eventId, title, version, numbers }: { eventId: string; title: string; version: number; numbers: CancelNumbers }) {
  const router = useRouter();
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const matches = typed.trim().toLowerCase() === title.trim().toLowerCase();

  async function cancel() {
    if (!matches || busy) return;
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/studio/events/${eventId}/cancel`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ version, confirm: true }) }).catch(() => null);
    const body = await res?.json().catch(() => null);
    setBusy(false);
    if (!res?.ok) {
      setError(body?.error?.code === "version_conflict" ? "Someone else changed this event. Reload the page and look again before cancelling." : (body?.error?.message ?? "We could not cancel the event. Nothing was changed."));
      return;
    }
    ref.current?.close();
    router.refresh();
  }

  return (
    <>
      <Button variant="destructive" onClick={() => { setTyped(""); setError(null); ref.current?.showModal(); }} aria-haspopup="dialog">Cancel event</Button>
      <dialog ref={ref} aria-labelledby={`${id}-h`} aria-describedby={`${id}-d`} className="m-auto w-[min(32rem,calc(100vw-2rem))] rounded-md border border-control bg-paper p-5 text-ink backdrop:bg-black/50">
        <h2 id={`${id}-h`} className="text-xl">Cancel {title}?</h2>
        <div id={`${id}-d`} className="mt-3 space-y-2 text-sm">
          <p>This cannot be undone. Buyers are told the event is cancelled, their tickets stop working at the door at once, and every paid order is refunded in full.</p>
          <ul className="list-disc pl-5">
            <li><strong>{numbers.orders}</strong> paid {numbers.orders === 1 ? "order" : "orders"}, <strong>{numbers.tickets}</strong> {numbers.tickets === 1 ? "ticket" : "tickets"} cancelled</li>
            <li><strong><Money cents={numbers.refundCents} /></strong> refunded to buyers</li>
            {numbers.holds > 0 ? <li>{numbers.holds} {numbers.holds === 1 ? "hold" : "holds"} in checkout released (a payment already in progress is refunded when it lands)</li> : null}
            {numbers.used > 0 ? <li>{numbers.used} {numbers.used === 1 ? "ticket was" : "tickets were"} already used and stay valid as a record</li> : null}
          </ul>
          <p className="text-text-secondary">Refunds are sent one by one and retried if the payment provider is slow. You will see any that need a person.</p>
        </div>
        <label htmlFor={`${id}-t`} className="mt-4 block text-sm font-medium">Type the event name to confirm</label>
        <input id={`${id}-t`} value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" placeholder={title} className="mt-1 min-h-11 w-full rounded-sm border border-control bg-surface px-3" />
        {error ? <p role="alert" className="mt-2 text-sm font-medium text-danger">{error}</p> : null}
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <Button variant="secondary" onClick={() => ref.current?.close()} disabled={busy}>Keep the event</Button>
          <Button variant="destructive" onClick={() => void cancel()} disabled={!matches || busy} aria-busy={busy}>{busy ? "Cancelling…" : "Cancel the event and refund"}</Button>
        </div>
      </dialog>
    </>
  );
}
