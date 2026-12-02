"use client";

import { useState } from "react";
import { Money } from "@/components/shared/Money";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";

export interface AppliedPromo { code: string; discountCents: number; totalCents: number }

const WHY: Record<string, string> = {
  unknown: "We do not know that code for this event.",
  inactive: "That code is not active.",
  not_started: "That code is not valid yet.",
  expired: "That code has expired.",
  limit_reached: "That code has been fully used.",
};

/**
 * "Have a code?" (should-have S1). It asks the server what the code would take off THIS hold and shows it; nothing is final until the order
 * is created, where the server decides again under a lock. Removing the code puts the full total back.
 */
export function PromoBox({ holdId, applied, onApplied }: { holdId: string; applied: AppliedPromo | null; onApplied: (p: AppliedPromo | null) => void }) {
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);

  async function apply(e: React.FormEvent) {
    e.preventDefault();
    const value = code.trim();
    if (!value || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      const res = await fetch("/api/promo/preview", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ hold_id: holdId, code: value }) });
      const body = await res.json().catch(() => null);
      if (res.status === 429) { setError("You are going too fast. Try again in a moment."); return; }
      if (!res.ok) { setError(body?.error?.message ?? "We could not check that code. Try again."); return; }
      if (!body?.ok) { setError(WHY[body?.reason] ?? "That code cannot be used."); return; }
      onApplied({ code: value, discountCents: body.discount_cents, totalCents: body.total_cents });
      setCode("");
    } catch {
      setError("We could not reach the server. Try again.");
    } finally {
      setBusy(false);
    }
  }

  if (applied) {
    return (
      <div className="rounded-md border border-sand bg-surface p-4 text-sm" role="status">
        <p className="flex flex-wrap items-baseline justify-between gap-2">
          <span><span className="font-medium">Code {applied.code}</span> takes <Money cents={applied.discountCents} /> off.</span>
          <button type="button" onClick={() => onApplied(null)} className="min-h-9 font-medium underline underline-offset-4">Remove</button>
        </p>
        <p className="mt-1 text-text-secondary">You pay <Money cents={applied.totalCents} />, fees included. Confirmed when you pay.</p>
      </div>
    );
  }
  return (
    <form onSubmit={apply} noValidate className="flex items-start gap-2">
      <div className="flex-1">
        <Field name="promo" label="Promo code" autoComplete="off" value={code} onChange={(e) => { setCode(e.target.value); setError(undefined); }} error={error} disabled={busy} maxLength={30} />
      </div>
      <Button type="submit" variant="secondary" className="mt-7" disabled={busy || code.trim() === ""} aria-busy={busy}>{busy ? "Checking…" : "Apply"}</Button>
    </form>
  );
}
