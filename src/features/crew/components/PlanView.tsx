"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Money } from "@/components/shared/Money";
import { StatusBadge } from "@/components/shared/StatusBadge";
import { Button } from "@/components/ui/button";
import { formatEventWhen } from "@/lib/domain/dates";
import { cn } from "@/lib/utils";

export interface PlanData {
  plan: { id: string; name: string; status: string; expires_at: string; extended: boolean; host: string; is_host: boolean; can_extend: boolean; can_cancel: boolean };
  event: { slug: string; title: string; starts_at: string; ends_at: string; event_status: string };
  tier: { id: string; name: string; all_in_cents: number };
  seats: Array<{ id: string; seat_no: number; status: string; display_name: string | null; is_mine: boolean; is_host: boolean }>;
  my_seat: { seat_id: string; status: string; order_id: string | null; can_pay: boolean } | null;
  server_now: string;
}

const SEAT_LABEL: Record<string, string> = { invited: "Open seat", claimed: "Joined", paying: "Paying…", paid: "Paid", payment_failed: "Payment failed", released: "Released", removed: "Removed", declined: "Left" };
const PLAN_NOTE: Record<string, string> = {
  completed: "Everyone is in.",
  partially_completed: "Time ran out. Seats that were paid keep their tickets; the rest went back on sale.",
  expired: "Time ran out and nobody paid, so every seat went back on sale.",
  cancelled: "The host cancelled this plan. Seats that were paid keep their tickets.",
};

function remaining(expiresAt: string, offset: number) {
  return Math.max(0, Math.ceil((Date.parse(expiresAt) - (Date.now() + offset)) / 1000));
}

/**
 * The live plan (plan 32.3). Polls every 3 seconds (paused while the tab is hidden, immediate when it returns). The timer counts
 * down from the SERVER's clock, re-measured on every poll, so two browsers show the same time left. Nothing here is authoritative:
 * every state is read from the database, every action is checked again there.
 */
export function PlanView({ initial, signedIn }: { initial: PlanData; signedIn: boolean }) {
  const router = useRouter();
  const [data, setData] = useState(initial);
  const [secs, setSecs] = useState(() => Math.max(0, Math.ceil((Date.parse(initial.plan.expires_at) - Date.parse(initial.server_now)) / 1000)));
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [flash, setFlash] = useState<Set<string>>(new Set());
  const [announce, setAnnounce] = useState("");
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [failures, setFailures] = useState(0);
  const offset = useRef(0);
  const prev = useRef(new Map(initial.seats.map((s) => [s.id, s.status])));
  const planId = initial.plan.id;
  const live = data.plan.status === "open";

  const apply = useCallback((d: PlanData) => {
    offset.current = Date.parse(d.server_now) - Date.now();
    const changed = new Set<string>(); const said: string[] = [];
    for (const s of d.seats) {
      if (prev.current.get(s.id) !== s.status) {
        changed.add(s.id);
        if (s.status === "claimed" && s.display_name) said.push(`${s.display_name} joined`);
        if (s.status === "paid" && s.display_name) said.push(`${s.display_name} paid`);
      }
      prev.current.set(s.id, s.status);
    }
    if (changed.size) { setFlash(changed); window.setTimeout(() => setFlash(new Set()), 800); }
    if (said.length) setAnnounce(said.join(". "));
    setData(d);
    setSecs(remaining(d.plan.expires_at, offset.current));
  }, []);

  const poll = useCallback(async () => {
    try {
      const r = await fetch(`/api/plans/${planId}`, { cache: "no-store" });
      if (!r.ok) throw new Error(String(r.status));
      apply((await r.json()) as PlanData);
      setFailures(0);
    } catch { setFailures((n) => n + 1); }
  }, [planId, apply]);

  // poll every 3 s (10 s after repeated failures), stop once the plan has reached a final state, pause while hidden
  useEffect(() => {
    if (!live) return;
    let id: number;
    const loop = () => { id = window.setTimeout(async () => { if (!document.hidden) await poll(); loop(); }, failures >= 3 ? 10_000 : 3000); };
    loop();
    const vis = () => { if (!document.hidden) void poll(); };
    document.addEventListener("visibilitychange", vis);
    return () => { window.clearTimeout(id); document.removeEventListener("visibilitychange", vis); };
  }, [live, poll, failures]);

  useEffect(() => {
    const t = window.setInterval(() => setSecs(remaining(data.plan.expires_at, offset.current)), 1000);
    return () => window.clearInterval(t);
  }, [data.plan.expires_at]);

  async function act(key: string, url: string) {
    setBusy(key); setMessage(null);
    try {
      const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
      const b = await r.json().catch(() => null);
      if (r.status === 401) { router.push(`/login?next=${encodeURIComponent(`/plans/${planId}`)}`); return; }
      if (!r.ok) {
        const code = b?.error?.code;
        setMessage(code === "seat_taken" ? "Someone just took that seat." : code === "already_in_plan" ? "You already have a seat in this plan." : code === "plan_not_open" ? "This plan has ended." : b?.error?.message ?? "That did not work. Try again.");
      }
      await poll();
    } catch { setMessage("We could not reach the server. Try again."); } finally { setBusy(null); setConfirmCancel(false); }
  }

  const join = () => {
    const free = data.seats.find((s) => s.status === "invited");
    if (!free) { setMessage("This plan is full."); return; }
    if (!signedIn) { router.push(`/login?next=${encodeURIComponent(`/plans/${planId}`)}`); return; }
    void act("join", `/api/plans/${planId}/seats/${free.id}/claim`);
  };

  const mm = String(Math.floor(secs / 60)).padStart(2, "0"), ss = String(secs % 60).padStart(2, "0");
  const open = data.seats.filter((s) => s.status === "invited").length;
  const waiting = secs === 0 && live; // the deadline passed but a payment is still being confirmed
  const final = !live;
  const mine = data.my_seat;
  const origin = typeof window !== "undefined" ? window.location.origin : "";

  return (
    <div>
      <p className="flex items-center gap-2 text-sm text-text-secondary"><span>{data.plan.host}&apos;s plan</span><StatusBadge status={data.plan.status === "open" ? "open" : data.plan.status} /></p>
      <h1 className="mt-1 text-3xl">{data.plan.name}</h1>
      <p className="mt-1 text-text-secondary"><Link className="underline underline-offset-4" href={`/events/${data.event.slug}`}>{data.event.title}</Link> · {formatEventWhen(data.event.starts_at, data.event.ends_at)}</p>

      {live ? (
        <div className={cn("mt-5 flex items-baseline justify-between gap-3 rounded-md border bg-surface px-4 py-3", secs > 0 && secs <= 120 ? "border-warning" : "border-sand")}>
          <span className="text-sm text-text-secondary">{waiting ? "Waiting for payments to finish" : "Seats are held for"}</span>
          <span aria-hidden className={cn("tabular text-2xl font-semibold", secs > 0 && secs <= 120 && "text-warning")}>{mm}:{ss}</span>
          <span className="sr-only" role="timer">{waiting ? "Waiting for payments to finish" : `${Math.floor(secs / 60)} minutes ${secs % 60} seconds left`}</span>
        </div>
      ) : (
        <p role="status" className="mt-5 rounded-md border border-sand bg-surface p-4">{PLAN_NOTE[data.plan.status] ?? "This plan has ended."}</p>
      )}

      <ul className="mt-5 divide-y divide-sand rounded-md border border-sand bg-surface" aria-label="Seats">
        {data.seats.map((s) => {
          const muted = ["released", "removed", "declined"].includes(s.status);
          const you = s.is_mine;
          return (
            <li key={s.id} className={cn("flex flex-wrap items-center justify-between gap-3 px-4 py-3 transition-colors duration-300", flash.has(s.id) && "bg-sand", muted && "text-text-secondary")}>
              <span>
                <span className="font-medium">{s.status === "invited" ? "Open seat" : `${s.display_name ?? "Guest"}${you ? " (you)" : ""}${s.is_host ? " · host" : ""}`}</span>
                {s.status === "invited" ? null : <span className="ml-2 text-sm text-text-secondary">{SEAT_LABEL[s.status] ?? s.status}</span>}
              </span>
              <span className="flex items-center gap-3">
                {s.status === "paid" ? <span className="flex items-center gap-1 text-sm font-medium text-success"><svg aria-hidden viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>Paid</span> : null}
                {you && mine?.can_pay && live ? (
                  <Link href={`/events/${data.event.slug}/checkout?plan=${planId}&seat=${s.id}`} className="inline-flex min-h-11 items-center rounded-sm bg-terracotta px-4 font-medium text-on-primary hover:brightness-95">
                    {s.status === "payment_failed" ? "Try again" : "Pay"} <span className="ml-1"><Money cents={data.tier.all_in_cents} /></span>
                  </Link>
                ) : null}
                {you && s.status === "paying" && mine?.order_id ? <Link href={`/account/orders/${mine.order_id}`} className="min-h-11 content-center font-medium underline underline-offset-4">Continue</Link> : null}
                {you && s.status === "paid" && mine?.order_id ? <Link href={`/account/orders/${mine.order_id}`} className="min-h-11 content-center text-sm font-medium underline underline-offset-4">View order</Link> : null}
                {!you && data.plan.is_host && live && s.status === "claimed" && !s.is_host ? (
                  <button type="button" disabled={busy !== null} onClick={() => void act(`rm-${s.id}`, `/api/plans/${planId}/seats/${s.id}/remove`)} className="min-h-11 text-sm font-medium underline underline-offset-4">Remove {s.display_name}</button>
                ) : null}
                {you && !s.is_host && live && s.status === "claimed" ? (
                  <button type="button" disabled={busy !== null} onClick={() => void act("leave", `/api/plans/${planId}/seats/${s.id}/leave`)} className="min-h-11 text-sm font-medium underline underline-offset-4">Leave</button>
                ) : null}
              </span>
            </li>
          );
        })}
      </ul>

      {live && !mine && open > 0 ? (
        <div className="mt-4">
          <Button onClick={join} disabled={busy !== null}>{busy === "join" ? "Joining…" : signedIn ? "Join this plan" : "Sign in to join this plan"}</Button>
        </div>
      ) : null}
      {live && !mine && open === 0 ? <p className="mt-4 text-sm font-medium">This plan is full.</p> : null}
      {message ? <p role="alert" className="mt-3 text-sm font-medium text-danger">{message}</p> : null}
      <p role="status" aria-live="polite" className="sr-only">{announce}</p>
      {failures >= 3 ? <p className="mt-3 text-sm font-medium text-warning">Connection trouble. We will keep trying.</p> : null}

      <p className="mt-4 text-sm text-text-secondary">Price per seat <Money cents={data.tier.all_in_cents} className="font-medium" /> (fees included). {live ? `${data.seats.filter((s) => ["invited", "claimed", "paying", "payment_failed"].includes(s.status)).length} seats are still held.` : ""}</p>

      {live ? (
        <section aria-labelledby="inv-h" className="mt-8 rounded-md border border-sand bg-surface p-4">
          <h2 id="inv-h" className="text-lg">Invite your crew</h2>
          <p className="mt-1 text-sm text-text-secondary">Anyone with this link can take a free seat while the timer runs.</p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <input readOnly aria-label="Plan link" value={`${origin}/plans/${planId}`} onFocus={(e) => e.currentTarget.select()} className="min-h-11 min-w-0 flex-1 rounded-sm border border-control bg-paper px-3 text-sm" />
            <Button variant="secondary" onClick={() => { void navigator.clipboard?.writeText(`${origin}/plans/${planId}`).then(() => setMessage("Link copied."), () => setMessage("Select the link and copy it.")); }}>Copy link</Button>
          </div>
        </section>
      ) : null}

      {data.plan.is_host && live ? (
        <section aria-label="Host controls" className="mt-4 flex flex-wrap gap-3">
          {data.plan.can_extend ? <Button variant="secondary" disabled={busy !== null} onClick={() => void act("extend", `/api/plans/${planId}/extend`)}>{busy === "extend" ? "Extending…" : "Extend by 10 minutes"}</Button> : null}
          {data.plan.can_cancel ? (confirmCancel ? (
            <span role="alertdialog" aria-label="Cancel the plan" className="flex flex-wrap items-center gap-2 rounded-md border border-danger bg-surface p-3 text-sm">
              Unpaid seats will be released. Seats already paid keep their tickets.
              <Button variant="destructive" density="dense" disabled={busy !== null} onClick={() => void act("cancel", `/api/plans/${planId}/cancel`)}>Cancel plan</Button>
              <Button variant="tertiary" density="dense" onClick={() => setConfirmCancel(false)}>Keep it</Button>
            </span>
          ) : <Button variant="destructive" onClick={() => setConfirmCancel(true)}>Cancel plan</Button>) : null}
        </section>
      ) : null}

      {final && mine && mine.status === "paid" ? <Link href="/account/tickets" className="mt-6 inline-flex min-h-11 items-center rounded-sm bg-terracotta px-4 font-medium text-on-primary hover:brightness-95">Open your tickets</Link> : null}
    </div>
  );
}
