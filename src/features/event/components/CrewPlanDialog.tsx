"use client";

import { useRouter } from "next/navigation";
import { useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";

/**
 * "Buy with friends" (plan 32.2 A). The host chooses how many seats (2 to 6, never more than what is available or allowed per
 * order) and, if they like, a name. ONE shared hold is made for the whole crew; each person then pays only for their own seat.
 * The request key is kept for this event and ticket type, so a double click or a retry returns the same plan.
 */
export function CrewPlanDialog({ eventId, tierId, tierName, max, signedInHint }: { eventId: string; tierId: string; tierName: string; max: number; signedInHint?: boolean }) {
  const router = useRouter();
  const dialogId = useId();
  const [open, setOpen] = useState(false);
  const [seats, setSeats] = useState(Math.min(3, max));
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ text: string; planId?: string } | null>(null);
  const memory = useRef<string | null>(null);
  const top = Math.min(6, max);

  if (top < 2) return null; // not enough tickets for a crew

  const key = () => {
    const k = `tessera:plan:${eventId}:${tierId}`;
    try { const kept = window.sessionStorage.getItem(k); if (kept) return kept; } catch { /* storage blocked */ }
    memory.current ??= `p${crypto.randomUUID().replace(/-/g, "")}`;
    try { window.sessionStorage.setItem(k, memory.current); } catch { /* ignore */ }
    return memory.current;
  };

  async function create() {
    setBusy(true); setError(null);
    try {
      const res = await fetch("/api/plans", { method: "POST", headers: { "content-type": "application/json", "idempotency-key": key() }, body: JSON.stringify({ event_id: eventId, ticket_type_id: tierId, seats, ...(name.trim() ? { name: name.trim() } : {}) }) });
      const b = await res.json().catch(() => null);
      if (res.status === 401) { router.push(`/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`); return; }
      if (res.ok) { router.push(`/plans/${b.plan_id}`); return; }
      const code = b?.error?.code;
      if (code === "plan_exists") setError({ text: "You already have an open plan for this event.", planId: b.error.details?.detail });
      else if (code === "sold_out") setError({ text: `Only ${b.error.details?.detail ?? "a few"} left. Choose fewer seats.` });
      else setError({ text: b?.error?.message ?? "That did not work. Try again." });
    } catch { setError({ text: "We could not reach the server. Try again." }); } finally { setBusy(false); }
  }

  if (!open) {
    return (
      <div className="mt-3">
        <Button variant="secondary" className="w-full" onClick={() => setOpen(true)} aria-haspopup="dialog">Buy with friends</Button>
        <p className="mt-1 text-xs text-text-secondary">Hold seats together. Everyone pays for their own.{signedInHint ? "" : ""}</p>
      </div>
    );
  }
  return (
    <div role="dialog" aria-labelledby={`${dialogId}-h`} className="mt-3 rounded-md border border-control bg-paper p-4">
      <h3 id={`${dialogId}-h`} className="text-lg">Buy with friends</h3>
      <p className="mt-1 text-sm text-text-secondary">We hold {tierName} seats for your crew. Send them the link; each person pays only for their own seat. Seats nobody pays for go back on sale when the time runs out.</p>
      <div className="mt-3 flex items-center justify-between gap-3">
        <span id={`${dialogId}-n`} className="font-medium">Seats</span>
        <div role="group" aria-labelledby={`${dialogId}-n`} className="flex items-center">
          <button type="button" aria-label="One fewer seat" disabled={seats <= 2 || busy} onClick={() => setSeats(seats - 1)} className="grid size-11 place-items-center rounded-l-sm border border-control text-xl disabled:opacity-40"><span aria-hidden>−</span></button>
          <output aria-live="polite" className="tabular grid h-11 min-w-12 place-items-center border-y border-control px-3 font-semibold">{seats}</output>
          <button type="button" aria-label="One more seat" disabled={seats >= top || busy} onClick={() => setSeats(seats + 1)} className="grid size-11 place-items-center rounded-r-sm border border-control text-xl disabled:opacity-40"><span aria-hidden>+</span></button>
        </div>
      </div>
      <label htmlFor={`${dialogId}-name`} className="mt-3 block text-sm font-medium">Plan name (optional)</label>
      <input id={`${dialogId}-name`} value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="Friday crew" className="mt-1 min-h-11 w-full rounded-sm border border-control bg-surface px-3" />
      <div className="mt-4 flex gap-2">
        <Button onClick={() => void create()} disabled={busy} aria-busy={busy} className="flex-1">{busy ? "Creating…" : "Create plan"}</Button>
        <Button variant="tertiary" onClick={() => setOpen(false)} disabled={busy}>Cancel</Button>
      </div>
      {error ? (
        <p role="alert" className="mt-3 text-sm font-medium text-danger">
          {error.text}{" "}
          {error.planId ? <a className="underline underline-offset-4" href={`/plans/${error.planId}`}>Open it</a> : null}
        </p>
      ) : null}
    </div>
  );
}
