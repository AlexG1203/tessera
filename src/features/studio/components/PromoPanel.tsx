"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Money } from "@/components/shared/Money";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";

export interface PromoRow { id: string; code: string; kind: "percent" | "amount"; value: number; max_uses: number | null; used_count: number; valid_from: string | null; valid_to: string | null; is_active: boolean }

/** Promo codes of one event (should-have S1). Writers create and switch codes; a viewer only reads. The database and RLS have the last word. */
export function PromoPanel({ eventId, codes, canWrite }: { eventId: string; codes: PromoRow[]; canWrite: boolean }) {
  const router = useRouter();
  const [code, setCode] = useState("");
  const [kind, setKind] = useState<"percent" | "amount">("percent");
  const [value, setValue] = useState("10");
  const [max, setMax] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [fields, setFields] = useState<Record<string, string>>({});

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(undefined); setFields({});
    const amount = Number(value);
    const body = { code: code.trim(), kind, value: kind === "amount" ? Math.round(amount * 100) : Math.round(amount), max_uses: max.trim() === "" ? null : Number(max) };
    const res = await fetch(`/api/studio/events/${eventId}/promo`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const out = await res?.json().catch(() => null);
    setBusy(false);
    if (!res?.ok) { setFields(out?.error?.fields ?? {}); setError(out?.error?.message ?? "We could not save that code."); return; }
    setCode(""); setMax("");
    router.refresh();
  }

  async function toggle(p: PromoRow) {
    setBusy(true); setError(undefined);
    const res = await fetch(`/api/studio/events/${eventId}/promo/${p.id}/active`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ active: !p.is_active }) }).catch(() => null);
    setBusy(false);
    if (!res?.ok) { setError("We could not change that code."); return; }
    router.refresh();
  }

  return (
    <section aria-labelledby="promo-h" className="space-y-4">
      <h2 id="promo-h" className="text-lg font-semibold">Promo codes</h2>
      <p className="max-w-2xl text-sm text-text-secondary">A code takes a percentage or a fixed amount off the ticket price. Fees are never discounted. A use is counted when the payment succeeds.</p>
      {codes.length === 0 ? (
        <p className="rounded-md border border-studio-border bg-studio-panel p-4 text-sm">No promo codes yet.</p>
      ) : (
        <div tabIndex={0} role="region" aria-label="Promo codes, scrollable" className="overflow-x-auto rounded-md border border-studio-border bg-studio-panel focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-lapis">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-studio-border text-xs text-text-secondary"><tr>{["Code", "Discount", "Used", "Status"].map((h) => <th key={h} scope="col" className="px-3 py-2">{h}</th>)}</tr></thead>
            <tbody className="divide-y divide-studio-border">
              {codes.map((p) => (
                <tr key={p.id}>
                  <td className="tabular px-3 py-2 font-medium">{p.code}</td>
                  <td className="px-3 py-2">{p.kind === "percent" ? `${p.value}% off` : <><Money cents={p.value} /> off</>}</td>
                  <td className="tabular px-3 py-2">{p.used_count}{p.max_uses ? ` of ${p.max_uses}` : ""}</td>
                  <td className="px-3 py-2">
                    {canWrite ? (
                      <button type="button" role="switch" aria-checked={p.is_active} aria-label={`${p.code} active`} onClick={() => void toggle(p)} disabled={busy} className="min-h-9 font-medium underline underline-offset-4 disabled:opacity-50">{p.is_active ? "On" : "Off"}</button>
                    ) : (p.is_active ? "On" : "Off")}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {canWrite ? (
        <form onSubmit={create} noValidate className="grid max-w-2xl gap-3 rounded-md border border-studio-border bg-studio-panel p-4 sm:grid-cols-2">
          <Field name="code" label="New promo code" value={code} onChange={(e) => setCode(e.target.value)} error={fields.code} maxLength={30} autoComplete="off" />
          <div className="flex flex-col gap-1.5">
            <label htmlFor="promo-kind" className="text-sm font-medium">Type</label>
            <select id="promo-kind" value={kind} onChange={(e) => { const k = e.target.value as "percent" | "amount"; setKind(k); setValue(k === "percent" ? "10" : "5"); }} className="min-h-11 rounded-sm border border-sand bg-surface px-3">
              <option value="percent">Percent off</option>
              <option value="amount">Fixed amount off (EUR)</option>
            </select>
          </div>
          <Field name="value" label={kind === "percent" ? "Percent" : "Amount (EUR)"} inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} error={fields.value} />
          <Field name="max_uses" label="Limit (optional)" inputMode="numeric" value={max} onChange={(e) => setMax(e.target.value)} error={fields.max_uses} hint="Leave empty for no limit." />
          <div className="sm:col-span-2">
            <Button type="submit" disabled={busy || code.trim() === ""} aria-busy={busy}>Add code</Button>
            {error ? <p role="alert" className="mt-2 text-sm font-medium text-danger">{error}</p> : null}
          </div>
        </form>
      ) : <p className="text-sm text-text-secondary">View only: you cannot change promo codes.</p>}
    </section>
  );
}
