"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { detectPreset, presetRange, type DatePreset } from "@/lib/domain/dates";

const CATEGORIES: Array<[string, string]> = [["festival", "Festival"], ["concert", "Concert"], ["club", "Club night"], ["conference", "Conference"], ["sports", "Sports"], ["culture", "Culture"]];
const PRESETS: Array<[Exclude<DatePreset, "custom">, string]> = [["any", "Any time"], ["today", "Today"], ["weekend", "This weekend"], ["week", "Next 7 days"], ["month", "This month"]];
const SORTS: Array<[string, string]> = [["soonest", "Soonest"], ["popular", "Popular this week"], ["price_asc", "Price: low to high"], ["newest", "Newest"]];

export interface Facets { cities: string[]; tags: string[]; maxPriceCents: number }

/**
 * The URL is the single source of truth: this component only EDITS the query string, and the server page re-renders.
 * Filters apply live (debounced for text and price); every combination is shareable and survives reload and Back.
 */
export function FilterPanel({ facets, nowIso, resultCount }: { facets: Facets; nowIso: string; resultCount?: number }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [pending, start] = useTransition();
  const idPrefix = useId();
  const now = new Date(nowIso);

  const get = (k: string) => params.getAll(k).flatMap((v) => v.split(",")).filter(Boolean);
  const from = params.get("from") ?? undefined, to = params.get("to") ?? undefined;
  const preset = detectPreset(from, to, now);

  const apply = (mutate: (p: URLSearchParams) => void) => {
    const next = new URLSearchParams(params.toString());
    mutate(next);
    next.delete("page"); // any filter change returns to page 1
    start(() => router.replace(next.size ? `${pathname}?${next}` : pathname, { scroll: false }));
  };
  const toggle = (key: string, value: string) =>
    apply((p) => {
      const cur = get(key);
      p.delete(key);
      (cur.includes(value) ? cur.filter((x) => x !== value) : [...cur, value]).forEach((v) => p.append(key, v));
    });

  // debounced text and price
  const [q, setQ] = useState(params.get("q") ?? "");
  const [price, setPrice] = useState(params.get("maxPrice") ?? "");
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    const t = setTimeout(
      () =>
        apply((p) => {
          if (q.trim()) p.set("q", q.trim());
          else p.delete("q");
          if (price) p.set("maxPrice", price);
          else p.delete("maxPrice");
        }),
      300,
    );
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, price]);

  const anyFilter = [...params.keys()].some((k) => k !== "sort" && k !== "page");
  const maxSlider = Math.ceil(facets.maxPriceCents / 100 / 10) * 10;
  const chip = "min-h-11 rounded-sm border px-3 text-sm font-medium transition-colors";

  return (
    <form role="search" aria-label="Filter events" onSubmit={(e) => e.preventDefault()} aria-busy={pending} className="flex flex-col gap-6">
      <div>
        <label htmlFor={`${idPrefix}-q`} className="text-sm font-medium">Search</label>
        <input id={`${idPrefix}-q`} type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Artist, event or city" maxLength={80}
          className="mt-1.5 min-h-11 w-full rounded-sm border border-sand bg-surface px-3 text-base" />
      </div>

      <fieldset>
        <legend className="mb-2 text-sm font-medium">When</legend>
        <div className="flex flex-wrap gap-2">
          {PRESETS.map(([id, label]) => (
            <button key={id} type="button" aria-pressed={preset === id} className={cn(chip, preset === id ? "border-ink bg-ink text-paper" : "border-sand bg-surface hover:bg-sand")}
              onClick={() => apply((p) => { const r = presetRange(id, now); p.delete("from"); p.delete("to"); if (r) { p.set("from", r.from); p.set("to", r.to); } })}>
              {label}
            </button>
          ))}
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2">
          <label className="text-xs text-text-secondary">From
            <input type="date" value={from ?? ""} onChange={(e) => apply((p) => (e.target.value ? p.set("from", e.target.value) : p.delete("from")))} className="mt-1 min-h-11 w-full rounded-sm border border-sand bg-surface px-2 text-sm text-ink" />
          </label>
          <label className="text-xs text-text-secondary">To
            <input type="date" value={to ?? ""} onChange={(e) => apply((p) => (e.target.value ? p.set("to", e.target.value) : p.delete("to")))} className="mt-1 min-h-11 w-full rounded-sm border border-sand bg-surface px-2 text-sm text-ink" />
          </label>
        </div>
      </fieldset>

      <fieldset>
        <legend className="mb-2 text-sm font-medium">Type</legend>
        <div className="flex flex-wrap gap-2">
          {CATEGORIES.map(([id, label]) => (
            <button key={id} type="button" aria-pressed={get("category").includes(id)} onClick={() => toggle("category", id)}
              className={cn(chip, get("category").includes(id) ? "border-ink bg-ink text-paper" : "border-sand bg-surface hover:bg-sand")}>{label}</button>
          ))}
        </div>
      </fieldset>

      {facets.cities.length > 0 ? (
        <fieldset>
          <legend className="mb-2 text-sm font-medium">City</legend>
          <div className="flex flex-wrap gap-2">
            {facets.cities.map((c) => (
              <button key={c} type="button" aria-pressed={get("city").includes(c)} onClick={() => toggle("city", c)}
                className={cn(chip, get("city").includes(c) ? "border-ink bg-ink text-paper" : "border-sand bg-surface hover:bg-sand")}>{c}</button>
            ))}
          </div>
        </fieldset>
      ) : null}

      {facets.tags.length > 0 ? (
        <fieldset>
          <legend className="mb-2 text-sm font-medium">Genre or topic</legend>
          <div className="flex flex-wrap gap-2">
            {facets.tags.map((t) => (
              <button key={t} type="button" aria-pressed={get("tag").includes(t)} onClick={() => toggle("tag", t)}
                className={cn(chip, get("tag").includes(t) ? "border-ink bg-ink text-paper" : "border-sand bg-surface hover:bg-sand")}>{t}</button>
            ))}
          </div>
        </fieldset>
      ) : null}

      <div>
        <label htmlFor={`${idPrefix}-price`} className="flex items-baseline justify-between text-sm font-medium">
          <span>Maximum price</span>
          <output className="tabular text-text-secondary">{price ? `€${price}` : "Any"}</output>
        </label>
        <input id={`${idPrefix}-price`} type="range" min={0} max={maxSlider} step={5} value={price || maxSlider} onChange={(e) => setPrice(Number(e.target.value) >= maxSlider ? "" : e.target.value)}
          aria-describedby={`${idPrefix}-price-hint`} className="mt-2 w-full accent-terracotta" />
        <p id={`${idPrefix}-price-hint`} className="mt-1 text-xs text-text-secondary">All-in price of the cheapest ticket you can buy now.</p>
      </div>

      <div className="flex flex-col gap-3">
        <label className="flex min-h-11 items-center gap-3 text-sm"><input type="checkbox" checked={params.get("family") === "1"} onChange={(e) => apply((p) => (e.target.checked ? p.set("family", "1") : p.delete("family")))} className="size-5 accent-terracotta" />Family-friendly</label>
        <label className="flex min-h-11 items-center gap-3 text-sm"><input type="checkbox" checked={params.get("available") === "1"} onChange={(e) => apply((p) => (e.target.checked ? p.set("available", "1") : p.delete("available")))} className="size-5 accent-terracotta" />Only with tickets available</label>
      </div>

      <div>
        <label htmlFor={`${idPrefix}-sort`} className="text-sm font-medium">Sort by</label>
        <select id={`${idPrefix}-sort`} value={params.get("sort") ?? "soonest"} onChange={(e) => apply((p) => (e.target.value === "soonest" ? p.delete("sort") : p.set("sort", e.target.value)))} className="mt-1.5 min-h-11 w-full rounded-sm border border-sand bg-surface px-3 text-base">
          {SORTS.map(([id, l]) => <option key={id} value={id}>{l}</option>)}
        </select>
      </div>

      {anyFilter ? (
        <Button type="button" variant="secondary" onClick={() => { setQ(""); setPrice(""); start(() => router.replace(pathname, { scroll: false })); }}>
          Clear all filters{resultCount !== undefined ? ` (${resultCount} events)` : ""}
        </Button>
      ) : null}
    </form>
  );
}
