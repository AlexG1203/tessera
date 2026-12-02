"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { CameraScanner } from "./CameraScanner";

type Result = "entered" | "duplicate" | "invalid" | "refunded" | "wrong_event";
interface Payload {
  result: Result;
  detail: string | null;
  occupancy: { entered: number; capacity: number | null };
  holder?: string; tier?: string; ticket_code?: string;
  first_scan?: { at: string; gate: string; method: string };
}
interface Hit { ticket_id: string; holder: string; tier: string; code: string; status: string; entered_at: string | null; can_manual: boolean }

const time = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: "Europe/Bucharest" });

/** Screen copy for each result (plan 31). Colour is never the only cue: every variant has an icon and words. */
function screen(p: Payload) {
  switch (p.result) {
    case "entered": return { tone: "ok", title: "Valid", line: [p.holder, p.tier].filter(Boolean).join(" · "), sub: p.ticket_code ?? "" };
    case "duplicate": return { tone: "bad", title: "Already entered", line: p.first_scan ? `First scan ${time(p.first_scan.at)} at ${p.first_scan.gate}` : "This ticket was already used", sub: [p.holder, p.tier].filter(Boolean).join(" · ") };
    case "refunded": return { tone: "bad", title: "Refunded or cancelled ticket", line: "Do not admit", sub: "" };
    case "wrong_event": return { tone: "warn", title: "Wrong event", line: "This ticket is for a different event", sub: "" };
    default:
      if (p.detail === "expired") return { tone: "warn", title: "Code expired", line: "Ask the guest to refresh their ticket", sub: "" };
      if (p.detail === "outside_entry_window" || p.detail === "event_not_open") return { tone: "warn", title: "Event not open for entry", line: "Entry is not open right now", sub: "" };
      if (p.detail === "stale_credential") return { tone: "warn", title: "Ticket was re-issued", line: "Ask the guest to refresh their ticket", sub: "" };
      return { tone: "bad", title: "Invalid ticket", line: "", sub: "" };
  }
}
const ICON = { ok: "M5 12.5l4.5 4.5L19 7.5", bad: "M7 7l10 10M17 7L7 17", warn: "M12 7v6M12 17h.01" } as const;
const TONE = { ok: "bg-success text-on-primary", bad: "bg-danger text-on-primary", warn: "bg-warning text-on-primary" } as const;

/**
 * The door (plan 31), online only. A scan (the camera, or a pasted token) goes to the server, which verifies it
 * and decides from the current state of the ticket. The result fills the screen. Valid clears itself after 2.5 s; everything else
 * waits for a tap so a rejection is never missed in a queue.
 */
export function DoorConsole({ eventId, eventTitle, role, initial, demoOpen }: { eventId: string; eventTitle: string; role: "scanner" | "lead"; initial: { entered: number; capacity: number | null }; demoOpen: boolean }) {
  const [tab, setTab] = useState<"scan" | "lookup">("scan");
  const [token, setToken] = useState("");
  const [gate, setGate] = useState("Main");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Payload | null>(null);
  const [occ, setOcc] = useState(initial);
  const [offline, setOffline] = useState(false);
  const dismiss = useRef<number | undefined>(undefined);
  const input = useRef<HTMLTextAreaElement>(null);

  const show = useCallback((p: Payload) => {
    setResult(p); setOcc(p.occupancy); setOffline(false);
    window.clearTimeout(dismiss.current);
    if (p.result === "entered") dismiss.current = window.setTimeout(() => setResult(null), 2500);
    try { navigator.vibrate?.(p.result === "entered" ? 80 : [200, 80, 200]); } catch { /* not supported */ }
  }, []);
  const close = useCallback(() => { window.clearTimeout(dismiss.current); setResult(null); setToken(""); window.setTimeout(() => input.current?.focus(), 0); }, []);

  async function post(url: string, body: unknown): Promise<Payload | null> {
    const ctl = new AbortController();
    const t = window.setTimeout(() => ctl.abort(), 5000);
    try {
      const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: ctl.signal });
      const data = await res.json().catch(() => null);
      if (!res.ok) { setOffline(res.status >= 500); setMessage(data?.error?.message ?? "That did not work."); return null; }
      setMessage(null);
      return data as Payload;
    } catch { setOffline(true); setMessage(null); return null; } finally { window.clearTimeout(t); }
  }
  const [message, setMessage] = useState<string | null>(null);

  /** What the camera calls with a code it read: exactly the check the paste form makes. Stable across renders so the camera is not restarted. */
  const gateRef = useRef(gate);
  useEffect(() => { gateRef.current = gate; }, [gate]);
  const onCameraToken = useCallback(async (t: string) => {
    setBusy(true);
    const p = await post("/api/checkin", { event_id: eventId, token: t, gate: gateRef.current });
    setBusy(false);
    if (p) show(p);
  }, [eventId, show]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const t = token.trim();
    if (!t || busy) return;
    setBusy(true);
    const p = await post("/api/checkin", { event_id: eventId, token: t, gate });
    setBusy(false);
    if (p) show(p);
  }

  useEffect(() => {
    const id = window.setInterval(async () => {
      if (document.hidden) return;
      try {
        const r = await fetch(`/api/door/${eventId}/occupancy`, { cache: "no-store" });
        if (r.ok) { const o = await r.json(); setOcc({ entered: o.entered, capacity: o.capacity }); setOffline(false); } else if (r.status >= 500) setOffline(true);
      } catch { setOffline(true); }
    }, 5000);
    return () => window.clearInterval(id);
  }, [eventId]);

  const pct = occ.capacity ? Math.min(100, (occ.entered / occ.capacity) * 100) : 0;
  const s = result ? screen(result) : null;

  return (
    <div className="mx-auto flex min-h-dvh max-w-md flex-col bg-paper">
      <header className="border-b border-sand p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0"><h1 className="truncate text-xl">{eventTitle}</h1><p className="text-sm text-text-secondary">{role === "lead" ? "Door lead" : "Scanner"}</p></div>
          <label className="text-xs"><span className="sr-only">Gate</span><input aria-label="Gate" value={gate} onChange={(e) => setGate(e.target.value.slice(0, 20))} className="w-20 rounded-sm border border-control bg-surface px-2 py-1 text-sm" /></label>
        </div>
        <div className="mt-3" aria-live="polite">
          <p className="tabular text-sm font-semibold">{occ.entered.toLocaleString("en")}{occ.capacity ? ` / ${occ.capacity.toLocaleString("en")}` : ""} inside</p>
          <div className="mt-1 h-2 rounded-pill bg-sand" role="progressbar" aria-label="Occupancy" aria-valuemin={0} aria-valuemax={occ.capacity ?? undefined} aria-valuenow={occ.entered}><div className={cn("h-2 rounded-pill", pct >= 95 ? "bg-warning" : "bg-terracotta")} style={{ width: `${pct}%` }} /></div>
        </div>
        {demoOpen ? <p className="mt-2 inline-block rounded-pill border border-warning px-2 py-0.5 text-xs font-semibold text-warning">Demo: entry window check disabled</p> : null}
      </header>
      {offline ? <p role="alert" className="bg-warning px-4 py-2 text-sm font-medium text-on-primary">Offline. Scanning is paused. Use lookup when the connection is back.</p> : null}

      <div role="tablist" aria-label="Door" className="grid grid-cols-2 border-b border-sand">
        {(["scan", "lookup"] as const).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={cn("min-h-12 text-base font-medium", tab === t ? "border-b-2 border-control" : "text-text-secondary")}>{t === "scan" ? "Scan" : "Lookup"}</button>
        ))}
      </div>

      <main className="flex-1 p-4">
        {tab === "scan" ? (
          <>
          <CameraScanner onToken={onCameraToken} resultOpen={result !== null} disabled={offline || busy} />
          <form onSubmit={submit} className="mt-6 space-y-3">
            <p className="text-sm text-text-secondary">Or paste the code from the guest&apos;s ticket.</p>
            <label htmlFor="tok" className="text-sm font-medium">Ticket code</label>
            <textarea id="tok" ref={input} rows={4} value={token} onChange={(e) => setToken(e.target.value)} spellCheck={false} autoComplete="off" autoCapitalize="off"
              className="w-full rounded-sm border border-control bg-surface p-3 font-mono text-xs" />
            {message ? <p role="alert" className="text-sm font-medium text-danger">{message}</p> : null}
            <button type="submit" disabled={busy || !token.trim() || offline} className="min-h-14 w-full rounded-sm bg-terracotta text-lg font-semibold text-on-primary disabled:opacity-50">{busy ? "Checking…" : "Check ticket"}</button>
          </form>
          </>
        ) : <Lookup eventId={eventId} gate={gate} onResult={show} />}
      </main>

      {result && s ? (
        <div role="alert" aria-live="assertive" className={cn("fixed inset-0 z-50 flex flex-col items-center justify-center gap-4 p-8 text-center", TONE[s.tone as keyof typeof TONE])} onClick={close}>
          <svg aria-hidden viewBox="0 0 24 24" className="size-24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d={ICON[s.tone as keyof typeof ICON]} /></svg>
          <p className="font-display text-5xl font-medium leading-tight">{s.title}</p>
          {s.line ? <p className="text-2xl">{s.line}</p> : null}
          {s.sub ? <p className="tabular text-lg opacity-90">{s.sub}</p> : null}
          <button type="button" onClick={(e) => { e.stopPropagation(); close(); }} className="mt-6 min-h-14 rounded-sm border-2 border-current px-8 text-xl font-semibold">{result.result === "entered" ? "Next" : "Dismiss"}</button>
        </div>
      ) : null}
    </div>
  );
}

function Lookup({ eventId, gate, onResult }: { eventId: string; gate: string; onResult: (p: Payload) => void }) {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [manual, setManual] = useState<Hit | null>(null);
  const [reason, setReason] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const t = useRef<number | undefined>(undefined);

  function onChange(v: string) {
    setQ(v);
    window.clearTimeout(t.current);
    if (v.trim().length < 2) { setHits(null); return; }
    t.current = window.setTimeout(async () => {
      const r = await fetch(`/api/door/${eventId}/lookup?q=${encodeURIComponent(v.trim())}`, { cache: "no-store" }).catch(() => null);
      if (r?.ok) setHits((await r.json()) as Hit[]); // the function returns a bare array
    }, 300);
  }
  async function admit() {
    if (!manual) return;
    setErr(null);
    const r = await fetch("/api/checkin/manual", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ event_id: eventId, ticket_id: manual.ticket_id, reason, gate }) }).catch(() => null);
    const body = await r?.json().catch(() => null);
    if (!r?.ok) { setErr(body?.error?.fields?.reason ?? body?.error?.message ?? "That did not work."); return; }
    setManual(null); setReason(""); onResult(body as Payload);
  }

  return (
    <div className="space-y-3">
      <label htmlFor="lk" className="text-sm font-medium">Guest name or ticket code</label>
      <input id="lk" type="search" value={q} onChange={(e) => onChange(e.target.value)} autoComplete="off" className="min-h-12 w-full rounded-sm border border-control bg-surface px-3 text-base" />
      {hits === null ? <p className="text-sm text-text-secondary">Type at least 2 characters.</p> : hits.length === 0 ? <p className="text-sm">No guest found.</p> : (
        <ul className="divide-y divide-sand rounded-sm border border-sand bg-surface">
          {hits.map((h) => (
            <li key={h.ticket_id} className="flex items-center justify-between gap-3 p-3">
              <span className="min-w-0"><span className="block font-medium">{h.holder}</span><span className="block text-sm text-text-secondary">{h.tier} · <span className="tabular">{h.code}</span></span>
                <span className="block text-sm">{h.entered_at ? `Entered ${time(h.entered_at)}` : h.status === "valid" ? "Not yet in" : h.status}</span></span>
              {h.can_manual ? <button type="button" onClick={() => setManual(h)} className="min-h-11 shrink-0 rounded-sm border border-control px-3 text-sm font-medium">Let in</button> : null}
            </li>
          ))}
        </ul>
      )}
      {manual ? (
        <div role="dialog" aria-modal="true" aria-labelledby="mh" className="fixed inset-0 z-40 grid place-items-end bg-ink/50 sm:place-items-center">
          <div className="w-full max-w-md rounded-t-md bg-paper p-5 sm:rounded-md">
            <h2 id="mh" className="text-xl">Let {manual.holder} in</h2>
            <p className="mt-1 text-sm text-text-secondary">No code was scanned. Say why; this is recorded under your name.</p>
            <div className="mt-3 flex flex-wrap gap-2">{["Phone not working", "Screenshot at limit", "Other"].map((r) => <button key={r} type="button" onClick={() => setReason(r === "Other" ? "" : r)} className="min-h-10 rounded-sm border border-sand bg-surface px-3 text-sm">{r}</button>)}</div>
            <label htmlFor="rs" className="mt-3 block text-sm font-medium">Reason</label>
            <input id="rs" value={reason} onChange={(e) => setReason(e.target.value)} className="min-h-11 w-full rounded-sm border border-control bg-surface px-3" />
            {err ? <p role="alert" className="mt-2 text-sm font-medium text-danger">{err}</p> : null}
            <div className="mt-4 flex gap-2"><button type="button" onClick={() => void admit()} disabled={reason.trim().length < 3} className="min-h-12 flex-1 rounded-sm bg-terracotta font-semibold text-on-primary disabled:opacity-50">Let in</button><button type="button" onClick={() => { setManual(null); setReason(""); }} className="min-h-12 rounded-sm border border-control px-4">Cancel</button></div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
