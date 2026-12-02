"use client";

import { useState } from "react";
import { EventCard } from "@/components/shared/EventCard";
import { formatDay } from "@/lib/domain/dates";
import { formatEuro } from "@/lib/domain/pricing";
import type { AskResult } from "@/lib/ask/engine";
import type { ResolvedFilters } from "@/lib/ask/types";

type Reply = AskResult & { server_now: string };

interface Chip { key: string; label: string; remove: (f: ResolvedFilters) => ResolvedFilters }

/** One chip per active filter, each removable. Removing sends the filters back WITHOUT a model call. */
function chipsFor(f: ResolvedFilters, dateLabel: string | null): Chip[] {
  const chips: Chip[] = [];
  f.categories.forEach((c) => chips.push({ key: `cat:${c}`, label: c[0]!.toUpperCase() + c.slice(1), remove: (x) => ({ ...x, categories: x.categories.filter((v) => v !== c) }) }));
  f.tags.forEach((t) => chips.push({ key: `tag:${t}`, label: t[0]!.toUpperCase() + t.slice(1), remove: (x) => ({ ...x, tags: x.tags.filter((v) => v !== t) }) }));
  f.cities.forEach((c) => chips.push({ key: `city:${c}`, label: c, remove: (x) => ({ ...x, cities: x.cities.filter((v) => v !== c) }) }));
  f.unknownCities.forEach((c) => chips.push({ key: `unk:${c}`, label: `${c} (no events)`, remove: (x) => ({ ...x, unknownCities: x.unknownCities.filter((v) => v !== c) }) }));
  if (f.from && f.to) {
    const text = dateLabel ?? (f.from === f.to ? formatDay(f.from) : `${formatDay(f.from)} to ${formatDay(f.to)}`);
    chips.push({ key: "dates", label: text, remove: (x) => ({ ...x, from: null, to: null }) });
  }
  if (f.maxPriceCents !== null) chips.push({ key: "price", label: `Under ${formatEuro(f.maxPriceCents)}`, remove: (x) => ({ ...x, maxPriceCents: null }) });
  if (f.family) chips.push({ key: "family", label: "Family-friendly", remove: (x) => ({ ...x, family: false }) });
  if (f.attendeeAge !== null) chips.push({ key: "age", label: `For age ${f.attendeeAge}`, remove: (x) => ({ ...x, attendeeAge: null }) });
  if (f.availableOnly) chips.push({ key: "avail", label: "Tickets available", remove: (x) => ({ ...x, availableOnly: false }) });
  if (f.q) chips.push({ key: "q", label: `Text: ${f.q}`, remove: (x) => ({ ...x, q: null }) });
  return chips;
}

const MODE_NOTE: Record<string, string> = {
  timeout: "The model was too slow, so we used rules.",
  api_error: "The model was unavailable, so we used rules.",
  refusal: "The model could not read that, so we used rules.",
  invalid_json: "The model's answer was unusable, so we used rules.",
  schema: "The model's answer was unusable, so we used rules.",
};

export function AskResults({ initial }: { initial: Reply }) {
  const [data, setData] = useState<Reply>(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const now = new Date(data.server_now);

  async function apply(filters: ResolvedFilters) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/ask", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ filters }) });
      const body = await res.json().catch(() => null);
      if (res.status === 429) { setError("You are asking quickly. Try again in a moment."); return; }
      if (!res.ok) { setError(body?.error?.message ?? "That did not work. Try again."); return; }
      setData({ ...(body as Reply), query: data.query, mode: data.mode, fallbackReason: data.fallbackReason });
    } catch {
      setError("We could not reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  const chips = chipsFor(data.filters, data.dateLabel);
  const suggestion = data.empty?.suggestion ?? null;

  return (
    <div aria-busy={busy}>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="sr-only">What we understood</h2>
        {chips.length ? (
          <ul className="flex flex-wrap gap-2" aria-label="Filters we understood">
            {chips.map((c) => (
              <li key={c.key}>
                <button type="button" onClick={() => void apply(c.remove(data.filters))} disabled={busy} aria-label={`Remove filter: ${c.label}`}
                  className="inline-flex min-h-11 items-center gap-2 rounded-sm border border-control bg-surface px-3 text-sm font-medium hover:bg-sand disabled:opacity-60">
                  {c.label}
                  <svg aria-hidden viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-text-secondary">No specific filters detected.</p>
        )}
      </div>

      <p className="mt-3 text-xs text-text-secondary">
        {data.mode === "model" ? "Read by the model; every result comes from our catalog." : data.mode === "rules_fallback" ? (MODE_NOTE[data.fallbackReason ?? ""] ?? "We used rules.") : "Rules mode: no model is involved, and every result comes from our catalog."}
      </p>
      {data.truncated ? <p className="mt-1 text-xs text-text-secondary">Your sentence was long, so we read the first 200 characters.</p> : null}
      {data.notes.length ? <p className="mt-1 text-sm text-text-secondary">{data.notes.join(". ")}</p> : null}

      <h2 className="mt-8 text-xl">{data.total === 0 ? "No events" : data.total === 1 ? "1 event" : `${data.total} events`}</h2>
      <p role="status" aria-live="polite" className="sr-only">{data.total} {data.total === 1 ? "event" : "events"} found</p>
      {error ? <p role="alert" className="mt-2 text-sm font-medium text-danger">{error}</p> : null}

      {data.total === 0 ? (
        <div className="mt-4 max-w-xl rounded-md border border-sand bg-surface p-5">
          {suggestion ? (
            <>
              <p className="text-lg">
                Nothing matches all of that. <span className="font-medium">{suggestion.action}</span> to see{" "}
                <span className="font-medium">{suggestion.example.title}</span> in {suggestion.example.city}, {formatDay(suggestion.example.startsAt, now)}
                {suggestion.example.fromAllInCents !== null ? <>, from {formatEuro(suggestion.example.fromAllInCents)}</> : null}
                {suggestion.count > 1 ? <> and {suggestion.count - 1} more</> : null}.
              </p>
              <button type="button" onClick={() => void apply(suggestion.filters)} disabled={busy} className="mt-4 min-h-11 rounded-sm bg-terracotta px-4 font-medium text-on-primary hover:brightness-95 disabled:opacity-60">
                {suggestion.action}
              </button>
            </>
          ) : (
            <p className="text-lg">Nothing matches that, and nothing close is on sale. Try a different sentence.</p>
          )}
        </div>
      ) : (
        <ul className="mt-6 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {data.results.map(({ event, reasons }, i) => (
            <li key={event.id} className="flex">
              <EventCard event={event} reasons={reasons} now={now} priority={i < 3} className="w-full" />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
