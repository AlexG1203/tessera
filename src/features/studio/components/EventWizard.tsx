"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useMemo, useState } from "react";
import { Money } from "@/components/shared/Money";
import { Button } from "@/components/ui/button";
import { publishBlockers, type Blocker, type Draft } from "@/lib/domain/publish-checklist";
import { CATEGORY_VALUES } from "@/lib/ask/types";
import type { EditorEvent, EditorPerformer, EditorTier, EditorVenue } from "@/lib/studio/event-editor";
import { cn } from "@/lib/utils";
import { useAutosave } from "../hooks/useAutosave";
import { DateTimeField, NumberField, SelectField, TextArea, TextField } from "./controls";

const STEPS = ["Basics", "Story", "Venue", "Schedule", "Tickets", "Lineup", "Review and publish"] as const;
const CATEGORY_LABEL: Record<string, string> = { festival: "Festival", concert: "Concert", club: "Club night", conference: "Conference", sports: "Sports", culture: "Culture" };
const REFUND: Array<{ value: EditorEvent["refund_policy"]; label: string }> = [
  { value: "until_7_days_before", label: "Refundable up to 7 days before the event" },
  { value: "until_start", label: "Refundable until the event starts" },
  { value: "none", label: "No refunds" },
];

type Fields = Pick<EditorEvent, "title" | "summary" | "description" | "category" | "tags" | "age_min" | "venue_id" | "starts_at" | "ends_at" | "doors_at" | "sales_start_at" | "sales_end_at" | "capacity" | "max_tickets_per_order" | "refund_policy" | "faq">;

function statusText(s: ReturnType<typeof useAutosave>["state"], at: Date | null): string {
  if (s === "saving") return "Saving…";
  if (s === "retrying") return "Could not save. Retrying…";
  if (s === "conflict") return "Someone else changed this";
  if (s === "forbidden") return "You can no longer save this";
  if (at) return `Saved ${at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Bucharest" })}`;
  return "All changes saved";
}

/**
 * The seven-step event wizard (plan 36). Every edit autosaves: fields after a quiet moment, and always before changing step.
 * The client checks the same rules as the server for instant feedback, but the database has the last word: a tier set over
 * capacity is refused by a trigger, and Publish runs the same checklist in SQL.
 */
export function EventWizard({ event, canWrite, orgQs, initialStep = 1 }: { event: EditorEvent; canWrite: boolean; orgQs: string; initialStep?: number }) {
  const router = useRouter();
  const [step, setStep] = useState(() => Math.min(Math.max(Math.trunc(initialStep) || 1, 1), STEPS.length));
  const [f, setF] = useState<Fields>(() => ({
    title: event.title === "Untitled event" ? "" : event.title, summary: event.summary, description: event.description, category: event.category, tags: event.tags,
    age_min: event.age_min, venue_id: event.venue_id, starts_at: event.starts_at, ends_at: event.ends_at, doors_at: event.doors_at, sales_start_at: event.sales_start_at,
    sales_end_at: event.sales_end_at, capacity: event.capacity, max_tickets_per_order: event.max_tickets_per_order, refund_policy: event.refund_policy, faq: event.faq,
  }));
  const [tiers, setTiers] = useState<EditorTier[]>(event.tiers);
  const [venues, setVenues] = useState<EditorVenue[]>(event.venues);
  const [performers, setPerformers] = useState<EditorPerformer[]>(event.performers);
  const [fieldErr, setFieldErr] = useState<Record<string, string>>({});
  const [serverBlockers, setServerBlockers] = useState<Blocker[] | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [publishError, setPublishError] = useState<string | null>(null);
  const [tierError, setTierError] = useState<string | null>(null);

  const onFieldError = useCallback((m: string) => setFieldErr((e) => ({ ...e, _save: m })), []);
  const save = useAutosave({ eventId: event.id, initialVersion: event.version, onFieldError });
  const disabled = !canWrite || event.status !== "draft";

  const set = <K extends keyof Fields>(key: K, value: Fields[K], opts: { now?: boolean } = {}) => {
    setF((p) => ({ ...p, [key]: value }));
    setFieldErr((e) => { const { [key as string]: _drop, _save: _s, ...rest } = e; void _drop; void _s; return rest; });
    if (!disabled) { save.queue({ [key]: value }); if (opts.now) void save.flush(); }
  };

  const venue = venues.find((v) => v.id === f.venue_id) ?? null;
  const draft: Draft = useMemo(() => ({
    title: f.title.trim() === "" ? "Untitled event" : f.title, summary: f.summary, category: f.category, description: f.description, venueId: f.venue_id, venueCapacity: venue?.capacity ?? null,
    startsAt: f.starts_at, endsAt: f.ends_at, doorsAt: f.doors_at, salesStartAt: f.sales_start_at, salesEndAt: f.sales_end_at, capacity: f.capacity,
    tiers: tiers.map((t) => ({ priceCents: t.price_cents, quantityTotal: t.quantity_total, isActive: t.is_active, saleStartAt: t.sale_start_at, saleEndAt: t.sale_end_at })),
  }), [f, tiers, venue]);
  const blockers = useMemo(() => publishBlockers(draft, new Date()), [draft]);
  const stepBlockers = (n: number) => blockers.filter((b) => b.step === n);
  const showBlockers = serverBlockers ?? blockers;

  async function go(to: number) {
    await save.flush(); // pending edits are sent BEFORE the step changes
    setStep(to);
    window.scrollTo({ top: 0 });
  }

  /** Inline validation shown on the field, mirroring the publish rules (the server still decides). */
  const err = (field: string) => fieldErr[field] ?? undefined;
  const dateErr = {
    ends: f.starts_at && f.ends_at && Date.parse(f.ends_at) <= Date.parse(f.starts_at) ? "The event must end after it starts." : undefined,
    doors: f.starts_at && f.doors_at && Date.parse(f.doors_at) > Date.parse(f.starts_at) ? "Doors must open before the event starts." : undefined,
    salesEnd: f.starts_at && f.sales_end_at && Date.parse(f.sales_end_at) > Date.parse(f.starts_at) ? "Ticket sales must end before the event starts." : undefined,
    salesOrder: f.sales_start_at && f.sales_end_at && Date.parse(f.sales_start_at) >= Date.parse(f.sales_end_at) ? "Sales must open before they close." : undefined,
  };

  const activeTotal = tiers.filter((t) => t.is_active).reduce((n, t) => n + t.quantity_total, 0);
  const capLimit = Math.min(f.capacity ?? Infinity, venue?.capacity ?? Infinity);
  const over = Number.isFinite(capLimit) && activeTotal > capLimit;

  async function publish() {
    setPublishing(true); setPublishError(null);
    await save.flush();
    try {
      const res = await fetch(`/api/studio/events/${event.id}/publish`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ version: save.version }) });
      const body = await res.json().catch(() => null);
      if (res.ok) { router.push(`/studio/events/${event.id}${orgQs}`); router.refresh(); return; }
      if (res.status === 422) { setServerBlockers(body.error.blockers as Blocker[]); return; }
      if (res.status === 409) { setPublishError("Someone else changed this event. Reload to see their changes."); return; }
      setPublishError(body?.error?.message ?? "We could not publish. Try again.");
    } catch { setPublishError("We could not reach the server. Try again."); } finally { setPublishing(false); }
  }

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl">{f.title.trim() || "New event"}</h1>
        <p role="status" aria-live="polite" className={cn("text-sm", save.state === "conflict" || save.state === "forbidden" ? "font-medium text-danger" : "text-text-secondary")}>{disabled ? "" : statusText(save.state, save.savedAt)}</p>
      </div>
      {!canWrite ? <p className="mt-2 rounded-sm border border-studio-border bg-studio-panel p-2 text-sm">You can look at this event but not change it.</p> : null}
      {fieldErr._save ? <p role="alert" className="mt-2 rounded-sm border border-danger bg-surface p-2 text-sm font-medium text-danger">{fieldErr._save}</p> : null}

      {save.state === "conflict" ? (
        <div role="alertdialog" aria-labelledby="conf-h" className="mt-4 rounded-md border border-danger bg-surface p-4">
          <h2 id="conf-h" className="text-base font-semibold">Someone else changed this</h2>
          <p className="mt-1 text-sm">Another person saved this event while you were editing. Reload to see their version, or keep what you typed and save it over theirs.</p>
          <div className="mt-3 flex gap-2">
            <Button density="dense" onClick={() => { save.adopt(save.currentOnServer ?? save.version); router.refresh(); window.location.reload(); }}>Reload latest</Button>
            <Button density="dense" variant="secondary" onClick={() => void save.overwrite()}>Keep my changes</Button>
          </div>
        </div>
      ) : null}

      <nav aria-label="Steps" className="mt-4">
        <ol className="flex flex-wrap gap-1 text-sm lg:flex-nowrap">
          {STEPS.map((name, i) => {
            const n = i + 1;
            const bad = stepBlockers(n).length > 0 && n < step;
            return (
              <li key={name} className="min-w-0 flex-1">
                <button type="button" onClick={() => void go(n)} aria-current={n === step ? "step" : undefined}
                  className={cn("flex min-h-10 w-full items-center gap-2 rounded-sm border px-2 text-left", n === step ? "border-ink bg-ink text-paper" : "border-studio-border bg-studio-panel hover:bg-studio-bg")}>
                  <span className="tabular grid size-5 shrink-0 place-items-center rounded-pill border text-xs">{n}</span>
                  <span className="truncate max-sm:sr-only max-md:not-sr-only">{name}</span>
                  {bad ? <span className="sr-only"> has problems</span> : null}
                </button>
              </li>
            );
          })}
        </ol>
        <p className="mt-1 text-xs text-text-secondary sm:hidden">Step {step} of {STEPS.length}: {STEPS[step - 1]}</p>
      </nav>

      <div className="mt-6 max-w-3xl space-y-5 rounded-md border border-studio-border bg-studio-panel p-5">
        <h2 className="text-lg font-semibold">{step}. {STEPS[step - 1]}</h2>

        {step === 1 ? (
          <>
            <TextField label="Title" value={f.title} onChange={(v) => set("title", v)} disabled={disabled} maxLength={120} error={err("title") ?? (f.title.trim().length > 0 && f.title.trim().length < 3 ? "Use at least 3 characters." : undefined)} />
            <TextField label="Summary" hint="One line shown on cards (240 characters at most)." value={f.summary ?? ""} onChange={(v) => set("summary", v)} disabled={disabled} maxLength={240} />
            <SelectField label="Category" value={f.category ?? ""} onChange={(v) => set("category", v === "" ? null : v, { now: true })} disabled={disabled} placeholder="Choose a category" options={CATEGORY_VALUES.map((c) => ({ value: c, label: CATEGORY_LABEL[c]! }))} />
            <TextField label="Tags" hint="Lowercase words separated by commas, for example techno, house." value={f.tags.join(", ")} disabled={disabled}
              onChange={(v) => set("tags", v.split(",").map((t) => t.trim().toLowerCase().replace(/\s+/g, "-")).filter(Boolean).slice(0, 12))} />
            <NumberField label="Minimum age" hint="Leave empty if there is none." value={f.age_min} onChange={(v) => set("age_min", v)} disabled={disabled} min={0} max={99} />
          </>
        ) : null}

        {step === 2 ? (
          <>
            <TextArea label="Description" hint="Plain text. Leave a blank line between paragraphs." value={f.description ?? ""} onChange={(v) => set("description", v)} disabled={disabled} rows={9} />
            <fieldset className="space-y-3">
              <legend className="text-sm font-medium">Good to know (up to 8 questions)</legend>
              {f.faq.map((q, i) => (
                <div key={i} className="grid gap-2 rounded-sm border border-studio-border p-3">
                  <TextField label={`Question ${i + 1}`} value={q.q} disabled={disabled} onChange={(v) => set("faq", f.faq.map((x, k) => (k === i ? { ...x, q: v } : x)))} />
                  <TextField label={`Answer ${i + 1}`} value={q.a} disabled={disabled} onChange={(v) => set("faq", f.faq.map((x, k) => (k === i ? { ...x, a: v } : x)))} />
                  {!disabled ? <button type="button" className="justify-self-start text-sm font-medium underline underline-offset-4" onClick={() => set("faq", f.faq.filter((_, k) => k !== i), { now: true })}>Remove question {i + 1}</button> : null}
                </div>
              ))}
              {!disabled && f.faq.length < 8 ? <Button density="dense" variant="secondary" onClick={() => set("faq", [...f.faq, { q: "", a: "" }])}>Add a question</Button> : null}
            </fieldset>
            <p className="text-sm text-text-secondary">Without a cover image we draw one from your title. You can add a photo later.</p>
          </>
        ) : null}

        {step === 3 ? <VenueStep venues={venues} value={f.venue_id} disabled={disabled} orgId={event.organization_id}
          onPick={(id) => { set("venue_id", id, { now: true }); const v = venues.find((x) => x.id === id); if (v && (f.capacity === null || f.capacity > v.capacity)) set("capacity", v.capacity); }}
          onCreated={(v) => { setVenues((p) => [...p, v]); set("venue_id", v.id, { now: true }); set("capacity", v.capacity); }} /> : null}

        {step === 4 ? (
          <>
            <p className="text-sm text-text-secondary">Times are in Bucharest time.</p>
            <div className="grid gap-4 sm:grid-cols-2">
              <DateTimeField label="Starts" value={f.starts_at} onChange={(v) => set("starts_at", v)} disabled={disabled} />
              <DateTimeField label="Ends" value={f.ends_at} onChange={(v) => set("ends_at", v)} disabled={disabled} error={dateErr.ends} />
              <DateTimeField label="Doors open (optional)" value={f.doors_at} onChange={(v) => set("doors_at", v)} disabled={disabled} error={dateErr.doors} />
              <span />
              <DateTimeField label="Ticket sales open" value={f.sales_start_at} onChange={(v) => set("sales_start_at", v)} disabled={disabled} error={dateErr.salesOrder} />
              <DateTimeField label="Ticket sales close" value={f.sales_end_at} onChange={(v) => set("sales_end_at", v)} disabled={disabled} error={dateErr.salesEnd} />
            </div>
            {!disabled && f.starts_at && (!f.sales_start_at || !f.sales_end_at) ? (
              <Button density="dense" variant="secondary" onClick={() => { set("sales_start_at", f.sales_start_at ?? new Date().toISOString()); set("sales_end_at", f.sales_end_at ?? new Date(Date.parse(f.starts_at!) - 3_600_000).toISOString(), { now: true }); }}>Open sales now, close 1 hour before the start</Button>
            ) : null}
            <NumberField label="Most tickets per order" value={f.max_tickets_per_order} onChange={(v) => set("max_tickets_per_order", v ?? 8)} disabled={disabled} min={1} max={20} />
            <fieldset>
              <legend className="text-sm font-medium">Refunds</legend>
              <div className="mt-2 space-y-2">
                {REFUND.map((r) => (
                  <label key={r.value} className="flex min-h-10 items-center gap-2 text-sm">
                    <input type="radio" name="refund" checked={f.refund_policy === r.value} disabled={disabled} onChange={() => set("refund_policy", r.value, { now: true })} className="size-4 accent-terracotta" />
                    {r.label}
                  </label>
                ))}
              </div>
            </fieldset>
          </>
        ) : null}

        {step === 5 ? (
          <>
            <NumberField label="Event capacity" hint={venue ? `The venue holds ${venue.capacity}.` : "Choose a venue first to see its capacity."} value={f.capacity} onChange={(v) => set("capacity", v)} disabled={disabled} min={1}
              error={venue && f.capacity !== null && f.capacity > venue.capacity ? `Event capacity ${f.capacity} exceeds venue capacity ${venue.capacity}.` : undefined} />
            <TierEditor eventId={event.id} tiers={tiers} setTiers={setTiers} disabled={disabled} setError={setTierError} />
            {tierError ? <p role="alert" className="text-sm font-medium text-danger">{tierError}</p> : null}
            <div role="group" aria-label="Capacity" className={cn("rounded-sm border p-3 text-sm", over ? "border-danger" : "border-studio-border")}>
              <p className="font-medium">{activeTotal.toLocaleString("en")} of {Number.isFinite(capLimit) ? capLimit.toLocaleString("en") : "no limit set"} seats assigned to ticket types</p>
              <div className="mt-2 h-2 rounded-pill bg-studio-bg"><div className={cn("h-2 rounded-pill", over ? "bg-danger" : "bg-terracotta")} style={{ width: `${Number.isFinite(capLimit) ? Math.min(100, (activeTotal / Math.max(1, capLimit)) * 100) : 0}%` }} /></div>
              {over ? <p className="mt-2 font-medium text-danger">Tiers total {activeTotal}; {venue && venue.capacity <= (f.capacity ?? Infinity) ? "venue" : "event"} capacity is {capLimit}.</p> : null}
            </div>
          </>
        ) : null}

        {step === 6 ? <LineupStep eventId={event.id} performers={performers} setPerformers={setPerformers} disabled={disabled} /> : null}

        {step === 7 ? (
          <>
            <dl className="grid gap-3 text-sm sm:grid-cols-2">
              <div><dt className="text-text-secondary">Title</dt><dd className="font-medium">{f.title || "Not set"}</dd></div>
              <div><dt className="text-text-secondary">Category</dt><dd className="font-medium">{f.category ? CATEGORY_LABEL[f.category] : "Not set"}</dd></div>
              <div><dt className="text-text-secondary">Venue</dt><dd className="font-medium">{venue ? `${venue.name}, ${venue.city} (${venue.capacity})` : "Not set"}</dd></div>
              <div><dt className="text-text-secondary">Capacity</dt><dd className="font-medium">{f.capacity ?? "Not set"}</dd></div>
              <div className="sm:col-span-2"><dt className="text-text-secondary">Ticket types</dt><dd className="font-medium">{tiers.filter((t) => t.is_active).map((t) => `${t.name} (${t.quantity_total})`).join(", ") || "None"}</dd></div>
            </dl>
            <section aria-labelledby="check-h" className="rounded-sm border border-studio-border p-3">
              <h3 id="check-h" className="text-base font-semibold">{showBlockers.length === 0 ? "Ready to publish" : `${showBlockers.length} ${showBlockers.length === 1 ? "thing" : "things"} to fix`}</h3>
              {showBlockers.length > 0 ? (
                <ul className="mt-2 space-y-2">
                  {showBlockers.map((b) => (
                    <li key={b.code} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                      <span>{b.message}</span>
                      <button type="button" onClick={() => void go(b.step)} className="min-h-9 font-medium underline underline-offset-4">Fix in step {b.step}</button>
                    </li>
                  ))}
                </ul>
              ) : <p className="mt-1 text-sm text-text-secondary">Everything is in place. Publishing puts the event on Explore and in Ask straight away.</p>}
              {!f.venue_id || performers.length === 0 || !event.cover_url ? (
                <p className="mt-3 border-t border-studio-border pt-2 text-xs text-text-secondary">Not required: {[!event.cover_url ? "add a cover image (we draw one from the title)" : null, performers.length === 0 ? "add a lineup" : null].filter(Boolean).join("; ")}.</p>
              ) : null}
            </section>
            {canWrite && event.status === "draft" ? (
              <div>
                <Button onClick={() => void publish()} disabled={publishing || showBlockers.length > 0} aria-busy={publishing}>{publishing ? "Publishing…" : "Publish event"}</Button>
                {publishError ? <p role="alert" className="mt-2 text-sm font-medium text-danger">{publishError}</p> : null}
              </div>
            ) : event.status !== "draft" ? <p className="text-sm">This event is {event.status}. <Link className="underline underline-offset-4" href={`/events/${event.slug}`}>View it</Link></p> : null}
          </>
        ) : null}
      </div>

      <div className="mt-4 flex max-w-3xl items-center justify-between">
        <Button variant="secondary" density="dense" onClick={() => void go(Math.max(1, step - 1))} disabled={step === 1}>Back</Button>
        {step < 7 ? <Button density="dense" onClick={() => void go(step + 1)} disabled={stepBlockers(step).some((b) => b.step === step && step === 5 && over)}>Continue</Button> : null}
      </div>
    </div>
  );
}

function VenueStep({ venues, value, disabled, orgId, onPick, onCreated }: { venues: EditorVenue[]; value: string | null; disabled: boolean; orgId: string; onPick: (id: string) => void; onCreated: (v: EditorVenue) => void }) {
  const [adding, setAdding] = useState(false);
  const [v, setV] = useState({ name: "", city: "", address: "", capacity: null as number | null });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function create() {
    setBusy(true); setErr(null);
    const res = await fetch("/api/studio/venues", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ organization_id: orgId, name: v.name, city: v.city, address: v.address || null, capacity: v.capacity }) }).catch(() => null);
    const body = await res?.json().catch(() => null);
    setBusy(false);
    if (!res?.ok) { setErr(body?.error?.message ?? "We could not add the venue."); return; }
    onCreated({ id: body.id, name: body.name, city: body.city, address: v.address || null, capacity: body.capacity });
    setAdding(false);
  }
  return (
    <>
      <SelectField label="Venue" value={value ?? ""} onChange={onPick} disabled={disabled} placeholder="Choose a venue" options={venues.map((x) => ({ value: x.id, label: `${x.name}, ${x.city} (${x.capacity} seats)` }))} />
      {!disabled ? (
        adding ? (
          <div className="grid gap-3 rounded-sm border border-studio-border p-3 sm:grid-cols-2">
            <TextField label="Venue name" value={v.name} onChange={(x) => setV({ ...v, name: x })} />
            <TextField label="City" value={v.city} onChange={(x) => setV({ ...v, city: x })} />
            <TextField label="Address (optional)" value={v.address} onChange={(x) => setV({ ...v, address: x })} />
            <NumberField label="Capacity" value={v.capacity} onChange={(x) => setV({ ...v, capacity: x })} min={1} />
            <div className="flex items-center gap-2 sm:col-span-2">
              <Button density="dense" onClick={() => void create()} disabled={busy || !v.name || !v.city || !v.capacity}>{busy ? "Adding…" : "Add venue"}</Button>
              <Button density="dense" variant="tertiary" onClick={() => setAdding(false)}>Cancel</Button>
              {err ? <p role="alert" className="text-sm font-medium text-danger">{err}</p> : null}
            </div>
          </div>
        ) : <Button density="dense" variant="secondary" onClick={() => setAdding(true)}>Add a venue</Button>
      ) : null}
    </>
  );
}

function TierEditor({ eventId, tiers, setTiers, disabled, setError }: { eventId: string; tiers: EditorTier[]; setTiers: React.Dispatch<React.SetStateAction<EditorTier[]>>; disabled: boolean; setError: (m: string | null) => void }) {
  const [draft, setDraft] = useState({ name: "", price: null as number | null, qty: null as number | null });
  const [busy, setBusy] = useState(false);

  async function add() {
    setBusy(true); setError(null);
    const res = await fetch(`/api/studio/events/${eventId}/tiers`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: draft.name, price_cents: Math.round((draft.price ?? 0) * 100), quantity_total: draft.qty, sort: tiers.length }) }).catch(() => null);
    const body = await res?.json().catch(() => null);
    setBusy(false);
    if (!res?.ok) { setError(body?.error?.message ?? "We could not add that ticket type."); return; }
    setTiers((p) => [...p, { id: body.id, name: body.name, description: null, price_cents: body.price_cents, quantity_total: body.quantity_total, quantity_sold: 0, held: 0, per_order_max: body.per_order_max, is_active: true, sort: body.sort, sale_start_at: null, sale_end_at: null }]);
    setDraft({ name: "", price: null, qty: null });
  }
  async function patch(t: EditorTier, change: { quantity_total?: number; price_cents?: number }) {
    setError(null);
    const res = await fetch(`/api/studio/events/${eventId}/tiers/${t.id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(change) }).catch(() => null);
    const body = await res?.json().catch(() => null);
    if (!res?.ok) { setError(body?.error?.message ?? "We could not change that ticket type."); return; }
    setTiers((p) => p.map((x) => (x.id === t.id ? { ...x, ...change } : x)));
  }
  async function remove(t: EditorTier) {
    setError(null);
    const res = await fetch(`/api/studio/events/${eventId}/tiers/${t.id}`, { method: "DELETE" }).catch(() => null);
    if (!res || (!res.ok && res.status !== 404)) { const body = await res?.json().catch(() => null); setError(body?.error?.message ?? "We could not delete that ticket type."); return; }
    setTiers((p) => p.filter((x) => x.id !== t.id));
  }

  return (
    <fieldset className="space-y-3">
      <legend className="text-sm font-medium">Ticket types</legend>
      {tiers.length === 0 ? <p className="text-sm text-text-secondary">No ticket types yet.</p> : (
        <div tabIndex={0} role="region" aria-label="Ticket types, scrollable" className="focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-lapis overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs text-text-secondary"><tr><th scope="col" className="py-1 pr-2">Name</th><th scope="col" className="px-2">Price</th><th scope="col" className="px-2">Quantity</th><th scope="col" className="px-2">Sold</th><th scope="col" /></tr></thead>
            <tbody className="divide-y divide-studio-border">
              {tiers.map((t) => (
                <tr key={t.id}>
                  <td className="py-2 pr-2 font-medium">{t.name}{t.is_active ? "" : " (off)"}</td>
                  <td className="px-2"><Money cents={t.price_cents} /></td>
                  <td className="px-2">
                    {disabled ? t.quantity_total : <input aria-label={`Quantity for ${t.name}`} type="number" min={1} defaultValue={t.quantity_total} className="min-h-9 w-24 rounded-sm border border-studio-border px-2"
                      onBlur={(e) => { const n = Number(e.target.value); if (n !== t.quantity_total && n >= 1) void patch(t, { quantity_total: n }); else e.target.value = String(t.quantity_total); }} />}
                  </td>
                  <td className="tabular px-2">{t.quantity_sold}</td>
                  <td className="py-1 text-right">{disabled || t.quantity_sold > 0 ? null : <button type="button" className="min-h-9 text-sm font-medium underline underline-offset-4" onClick={() => void remove(t)}>Remove {t.name}</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!disabled ? (
        <div className="grid items-end gap-3 rounded-sm border border-studio-border p-3 sm:grid-cols-[1fr_7rem_7rem_auto]">
          <TextField label="New ticket type" value={draft.name} onChange={(v) => setDraft({ ...draft, name: v })} />
          <NumberField label="Price (EUR)" value={draft.price} onChange={(v) => setDraft({ ...draft, price: v })} min={1} step={0.5} />
          <NumberField label="Quantity" value={draft.qty} onChange={(v) => setDraft({ ...draft, qty: v })} min={1} />
          <Button density="dense" onClick={() => void add()} disabled={busy || draft.name.trim().length < 2 || !draft.price || !draft.qty}>{busy ? "Adding…" : "Add"}</Button>
        </div>
      ) : null}
      <p className="text-xs text-text-secondary">Prices are the face value. A service fee is added at checkout and shown to the buyer up front.</p>
    </fieldset>
  );
}

function LineupStep({ eventId, performers, setPerformers, disabled }: { eventId: string; performers: EditorPerformer[]; setPerformers: (p: EditorPerformer[]) => void; disabled: boolean }) {
  const [name, setName] = useState("");
  const [kind, setKind] = useState<EditorPerformer["kind"]>("artist");
  const [msg, setMsg] = useState<string | null>(null);
  async function persist(next: EditorPerformer[]) {
    setMsg(null);
    const res = await fetch(`/api/studio/events/${eventId}/performers`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ performers: next }) }).catch(() => null);
    if (!res?.ok) { const b = await res?.json().catch(() => null); setMsg(b?.error?.message ?? "We could not save the lineup."); return; }
    setPerformers(next);
  }
  return (
    <>
      {performers.length === 0 ? <p className="text-sm text-text-secondary">No lineup yet. It is optional, but people like to know who is playing.</p> : (
        <ul className="divide-y divide-studio-border rounded-sm border border-studio-border">
          {performers.map((p) => (
            <li key={p.name} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
              <span><span className="font-medium">{p.name}</span> <span className="text-text-secondary">{p.kind}{p.headliner ? ", headliner" : ""}</span></span>
              {!disabled ? (
                <span className="flex gap-3">
                  <button type="button" className="min-h-9 font-medium underline underline-offset-4" onClick={() => void persist(performers.map((x) => (x.name === p.name ? { ...x, headliner: !x.headliner } : x)))}>{p.headliner ? "Remove headliner" : "Make headliner"}</button>
                  <button type="button" className="min-h-9 font-medium underline underline-offset-4" onClick={() => void persist(performers.filter((x) => x.name !== p.name))}>Remove {p.name}</button>
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {!disabled && performers.length < 20 ? (
        <div className="grid items-end gap-3 sm:grid-cols-[1fr_9rem_auto]">
          <TextField label="Add a performer" value={name} onChange={setName} maxLength={80} />
          <SelectField label="Kind" value={kind} onChange={(v) => setKind(v as EditorPerformer["kind"])} options={[{ value: "artist", label: "Artist" }, { value: "speaker", label: "Speaker" }, { value: "team", label: "Team" }, { value: "other", label: "Other" }]} />
          <Button density="dense" disabled={name.trim().length < 1} onClick={() => { void persist([...performers, { name: name.trim(), kind, role: null, slot_start: null, headliner: performers.length === 0 }]); setName(""); }}>Add</Button>
        </div>
      ) : null}
      {msg ? <p role="alert" className="text-sm font-medium text-danger">{msg}</p> : null}
    </>
  );
}
