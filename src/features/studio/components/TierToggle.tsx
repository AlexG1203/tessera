"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { cn } from "@/lib/utils";

/** Switch a ticket type on or off. Off releases any hold that is not already paying (a payment in flight is never cut off). */
export function TierToggle({ eventId, tierId, name, active, canWrite }: { eventId: string; tierId: string; name: string; active: boolean; canWrite: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function flip() {
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/studio/events/${eventId}/tiers/${tierId}/active`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ active: !active }) }).catch(() => null);
    setBusy(false);
    if (!res?.ok) {
      const b = await res?.json().catch(() => null);
      setError(b?.error?.message ?? "We could not change that.");
      return;
    }
    router.refresh();
  }

  if (!canWrite) return <span>{active ? "On" : "Off"}</span>;
  return (
    <span className="flex items-center gap-2">
      <button type="button" role="switch" aria-checked={active} aria-label={`${name} on sale`} onClick={() => void flip()} disabled={busy}
        className={cn("relative inline-flex h-6 w-11 items-center rounded-pill border border-control transition-colors disabled:opacity-50", active ? "bg-ink" : "bg-surface")}>
        <span className={cn("inline-block size-4 rounded-pill transition-transform", active ? "translate-x-6 bg-paper" : "translate-x-1 bg-ink")} />
      </button>
      <span>{active ? "On" : "Off"}</span>
      {error ? <span role="alert" className="text-xs font-medium text-danger">{error}</span> : null}
    </span>
  );
}
