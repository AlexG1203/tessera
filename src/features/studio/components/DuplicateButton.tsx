"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

/** "Duplicate" on the event manager (writers only, behind FEATURE_DUPLICATE). Creates a draft copy and opens it at its Schedule step. */
export function DuplicateButton({ eventId, orgId }: { eventId: string; orgId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function duplicate() {
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/studio/events/${eventId}/duplicate`, { method: "POST" }).catch(() => null);
    const body = await res?.json().catch(() => null);
    if (!res?.ok || !body?.id) {
      setBusy(false);
      setError(body?.error?.message ?? "We could not duplicate that event.");
      return;
    }
    router.push(`/studio/events/${body.id}?org=${orgId}&step=4`);
  }

  return (
    <span className="flex items-center gap-2">
      <button type="button" onClick={() => void duplicate()} disabled={busy} aria-busy={busy}
        className="min-h-10 rounded-sm border border-control px-3 text-sm font-medium hover:bg-sand disabled:opacity-50">
        {busy ? "Duplicating…" : "Duplicate"}
      </button>
      {error ? <span role="alert" className="text-xs font-medium text-danger">{error}</span> : null}
    </span>
  );
}
