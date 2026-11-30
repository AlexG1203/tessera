"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";

/** Creates a draft first, then opens it in the wizard: every later autosave then has an id and a version. */
export function NewEventButton({ orgId }: { orgId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function create() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/studio/events", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ organization_id: orgId }) });
      const body = await res.json().catch(() => null);
      if (!res.ok) { setError(body?.error?.message ?? "We could not create the event. Try again."); return; }
      router.push(`/studio/events/${body.id}?step=1`);
    } catch {
      setError("We could not reach the server. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex items-center gap-3">
      <Button onClick={create} disabled={busy} density="dense">{busy ? "Creating…" : "New event"}</Button>
      {error ? <p role="alert" className="text-sm font-medium text-danger">{error}</p> : null}
    </div>
  );
}
