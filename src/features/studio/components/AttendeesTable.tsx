"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { StatusBadge } from "@/components/shared/StatusBadge";
import { cn } from "@/lib/utils";

interface Row { ticket_id: string; code: string; attendee: string; email: string | null; tier: string; ticket_status: string; order_short: string; order_status: string; ordered_at: string; issued_at: string; checked_in_at: string | null }
interface Totals { tickets: number; valid: number; used: number; refunded: number; cancelled: number; checked_in: number; orders: number }
const FILTERS = [["", "All"], ["valid", "Valid"], ["used", "Used"], ["refunded", "Refunded"], ["cancelled", "Cancelled"]] as const;

const time = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Bucharest" });

/**
 * The attendee list (plan 37): searchable, filterable, keyset-paginated, and refreshed every 5 seconds while the tab is visible,
 * so a purchase made a moment ago appears without a reload. New rows are marked for a moment. Export is for owners and managers.
 */
export function AttendeesTable({ eventId, canExport }: { eventId: string; canExport: boolean }) {
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [rows, setRows] = useState<Row[]>([]);
  const [totals, setTotals] = useState<Totals | null>(null);
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  const known = useRef<Set<string>>(new Set());
  const query = useRef({ q: "", status: "" });
  const debounce = useRef<number | undefined>(undefined);

  const url = useCallback((extra: Record<string, string> = {}) => {
    const p = new URLSearchParams();
    if (query.current.q) p.set("q", query.current.q);
    if (query.current.status) p.set("status", query.current.status);
    for (const [k, v] of Object.entries(extra)) p.set(k, v);
    return `/api/studio/events/${eventId}/attendees${p.size ? `?${p}` : ""}`;
  }, [eventId]);

  const load = useCallback(async (silent: boolean) => {
    try {
      const res = await fetch(url(), { cache: "no-store" });
      if (!res.ok) { if (!silent) setError("We could not load the attendees. Try again."); return; }
      const body = (await res.json()) as { rows: Row[]; totals: Totals };
      const added = body.rows.filter((r) => !known.current.has(r.ticket_id)).map((r) => r.ticket_id);
      if (known.current.size > 0 && added.length) { setFresh(new Set(added)); window.setTimeout(() => setFresh(new Set()), 1500); }
      body.rows.forEach((r) => known.current.add(r.ticket_id));
      setRows(body.rows); setTotals(body.totals); setMore(body.rows.length === 50); setError(null);
    } catch { if (!silent) setError("We could not reach the server."); } finally { setLoading(false); }
  }, [url]);

  const refreshNow = useCallback(() => { known.current = new Set(); setLoading(true); void load(false); }, [load]);
  // the first load goes through a zero-delay timer, like every later refresh
  useEffect(() => { const id = window.setTimeout(() => void load(false), 0); return () => window.clearTimeout(id); }, [load]);
  useEffect(() => {
    const id = window.setInterval(() => { if (!document.hidden && !query.current.q) void load(true); }, 5000);
    return () => window.clearInterval(id);
  }, [load]);

  async function loadMore() {
    const last = rows[rows.length - 1];
    if (!last) return;
    const res = await fetch(url({ after_issued: last.issued_at, after_id: last.ticket_id }), { cache: "no-store" });
    if (!res.ok) return;
    const body = (await res.json()) as { rows: Row[] };
    body.rows.forEach((r) => known.current.add(r.ticket_id));
    setRows((p) => [...p, ...body.rows]); setMore(body.rows.length === 50);
  }

  function onSearch(v: string) {
    setQ(v);
    window.clearTimeout(debounce.current);
    debounce.current = window.setTimeout(() => { query.current = { ...query.current, q: v.trim() }; refreshNow(); }, 300);
  }
  function onFilter(v: string) { setStatus(v); query.current = { ...query.current, status: v }; refreshNow(); }
  const exportHref = `/api/studio/events/${eventId}/attendees.csv${q.trim() || status ? `?${new URLSearchParams({ ...(q.trim() ? { q: q.trim() } : {}), ...(status ? { status } : {}) })}` : ""}`;

  return (
    <section aria-label="Attendees">
      {totals ? (
        <dl className="grid grid-cols-2 gap-2 sm:grid-cols-5">
          {([["Tickets", totals.tickets], ["Valid", totals.valid], ["Checked in", totals.checked_in], ["Refunded", totals.refunded], ["Orders", totals.orders]] as const).map(([k, v]) => (
            <div key={k} className="rounded-sm border border-studio-border bg-studio-panel px-3 py-2"><dt className="text-xs text-text-secondary">{k}</dt><dd className="tabular text-lg font-semibold">{v.toLocaleString("en")}</dd></div>
          ))}
        </dl>
      ) : null}

      <div className="mt-3 flex flex-wrap items-end gap-3">
        <div className="min-w-48 flex-1">
          <label htmlFor="att-q" className="text-sm font-medium">Search</label>
          <input id="att-q" type="search" value={q} onChange={(e) => onSearch(e.target.value)} placeholder="Name, email, ticket code or order" className="mt-1 min-h-10 w-full rounded-sm border border-studio-border bg-surface px-3 text-sm" />
        </div>
        <div role="group" aria-label="Ticket status" className="flex flex-wrap gap-1">
          {FILTERS.map(([v, label]) => (
            <button key={v} type="button" aria-pressed={status === v} onClick={() => onFilter(v)} className={cn("min-h-10 rounded-sm border px-3 text-sm font-medium", status === v ? "border-ink bg-ink text-paper" : "border-studio-border bg-surface hover:bg-studio-bg")}>{label}</button>
          ))}
        </div>
        {canExport ? <a href={exportHref} className="inline-flex min-h-10 items-center rounded-sm border border-control px-3 text-sm font-medium hover:bg-sand">Export CSV</a>
          : <span className="inline-flex min-h-10 items-center rounded-sm border border-studio-border px-3 text-sm text-text-secondary" title="Only owners and managers can export">Export CSV (owners and managers)</span>}
      </div>

      {error ? <p role="alert" className="mt-3 text-sm font-medium text-danger">{error} <button type="button" className="underline" onClick={refreshNow}>Retry</button></p> : null}
      <p role="status" className="sr-only">{rows.length} {rows.length === 1 ? "ticket" : "tickets"} shown</p>

      {loading && rows.length === 0 ? <div className="mt-3 h-40 animate-pulse rounded-md bg-studio-border" aria-hidden /> : rows.length === 0 ? (
        <p className="mt-3 rounded-md border border-studio-border bg-studio-panel p-4 text-sm">{q || status ? "No attendees match that." : "No attendees yet."}</p>
      ) : (
        <div tabIndex={0} role="region" aria-label="Attendees, scrollable" className="focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-lapis mt-3 overflow-x-auto rounded-md border border-studio-border bg-studio-panel">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-studio-border text-xs text-text-secondary">
              <tr>{["Ticket", "Attendee", "Buyer email", "Type", "Ticket status", "Order", "Ordered", "Checked in"].map((h) => <th key={h} scope="col" className="whitespace-nowrap px-3 py-2">{h}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-studio-border">
              {rows.map((r) => (
                <tr key={r.ticket_id} className={cn("transition-colors duration-300", fresh.has(r.ticket_id) && "bg-sand")}>
                  <td className="tabular whitespace-nowrap px-3 py-2">{r.code}</td>
                  <td className="px-3 py-2 font-medium">{r.attendee}</td>
                  <td className="px-3 py-2">{r.email}</td>
                  <td className="px-3 py-2">{r.tier}</td>
                  <td className="px-3 py-2"><StatusBadge status={r.ticket_status} /></td>
                  <td className="whitespace-nowrap px-3 py-2"><span className="tabular mr-2">{r.order_short}</span><StatusBadge status={r.order_status} /></td>
                  <td className="whitespace-nowrap px-3 py-2">{time(r.ordered_at)}</td>
                  <td className="whitespace-nowrap px-3 py-2">{r.checked_in_at ? time(r.checked_in_at) : "Not yet"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {more ? <button type="button" onClick={() => void loadMore()} className="mt-3 min-h-10 rounded-sm border border-control px-4 text-sm font-medium hover:bg-sand">Load more</button> : null}
    </section>
  );
}
