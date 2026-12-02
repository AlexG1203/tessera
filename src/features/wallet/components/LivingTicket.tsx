"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { StatusBadge } from "@/components/shared/StatusBadge";
import { QrCode } from "./QrCode";

interface TokenReply { token: string; expires_at: string; server_now: string; refresh_after_seconds: number }
type Gone = { status: string };

const WHY: Record<string, string> = {
  used: "This ticket has been used.",
  refunded: "This ticket was refunded and can no longer be used.",
  cancelled: "This ticket was cancelled.",
  event_cancelled: "This event was cancelled.",
};

/**
 * The Living Ticket (plan 25.4). The QR carries a token that lives for 60 seconds and is refreshed every 45, timed from the
 * SERVER's clock. It pauses while the tab is hidden and refreshes at once when the tab returns with under 10 seconds left.
 * If the network drops it keeps the current code until it expires, then blurs it and shows the written ticket code.
 * A ticket that is no longer valid never shows a QR at all.
 */
export function LivingTicket({ ticketId, code, initialStatus }: { ticketId: string; code: string; initialStatus: "valid" | "used" | "refunded" | "cancelled" }) {
  const [token, setToken] = useState<TokenReply | null>(null);
  const [gone, setGone] = useState<Gone | null>(initialStatus === "valid" ? null : { status: initialStatus });
  const [stale, setStale] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const offset = useRef(0); // server time minus device time
  const timer = useRef<number | undefined>(undefined);
  const backoff = useRef(2000);
  const expiresMs = useRef(0);

  // The loader schedules itself. It lives in a ref so it can name itself without referring to a variable before it exists.
  const loadRef = useRef<() => Promise<void>>(async () => undefined);
  const again = useCallback((ms: number) => { timer.current = window.setTimeout(() => void loadRef.current(), ms); }, []);

  const load = useCallback(async () => {
    window.clearTimeout(timer.current);
    try {
      const res = await fetch(`/api/tickets/${ticketId}/token`, { cache: "no-store" });
      if (res.status === 409) {
        const body = await res.json().catch(() => null);
        setGone({ status: String(body?.error?.details?.detail ?? "cancelled") });
        setToken(null);
        return;
      }
      if (!res.ok) throw new Error(String(res.status));
      const t = (await res.json()) as TokenReply;
      offset.current = Date.parse(t.server_now) - Date.now();
      expiresMs.current = Date.parse(t.expires_at);
      setSecondsLeft(Math.max(0, Math.ceil((expiresMs.current - Date.parse(t.server_now)) / 1000))); // show it now, not after the first tick
      backoff.current = 2000;
      setToken(t);
      setStale(false);
      const jitter = (Math.random() - 0.5) * 4000; // plus or minus 2 s, so many phones do not refresh in the same instant
      again(Math.max(5000, t.refresh_after_seconds * 1000 + jitter));
    } catch {
      // keep showing the current code until it expires; retry with 2, 4, 8, up to 15 seconds
      again(backoff.current);
      backoff.current = Math.min(backoff.current * 2, 15000);
    }
  }, [ticketId, again]);

  useEffect(() => { loadRef.current = load; }, [load]);

  useEffect(() => {
    if (gone) return;
    again(0); // the first fetch goes through the same scheduler as every later one
    const onVis = () => {
      if (document.hidden) { window.clearTimeout(timer.current); return; }
      const left = expiresMs.current - (Date.now() + offset.current);
      if (left < 10_000) again(0);
      else again(Math.max(1000, left - 15_000));
    };
    document.addEventListener("visibilitychange", onVis);
    const tick = window.setInterval(() => {
      if (!expiresMs.current) return;
      const left = Math.max(0, Math.ceil((expiresMs.current - (Date.now() + offset.current)) / 1000));
      setSecondsLeft(left);
      if (left === 0) setStale(true);
    }, 1000);
    return () => { window.clearTimeout(timer.current); window.clearInterval(tick); document.removeEventListener("visibilitychange", onVis); };
  }, [gone, load, again]);

  if (gone) {
    return (
      <div className="rounded-md border border-sand bg-surface p-6 text-center">
        <p className="mb-3"><StatusBadge status={gone.status === "event_cancelled" ? "cancelled" : gone.status} /></p>
        <p className="font-medium">{WHY[gone.status] ?? "This ticket can no longer be used for entry."}</p>
        <p className="tabular mt-4 text-sm text-text-secondary">{code}</p>
      </div>
    );
  }

  return (
    <div className="rounded-md border border-sand bg-surface p-6">
      <div className="relative mx-auto aspect-square w-full max-w-[22rem]">
        {token ? (
          <QrCode value={token.token} label="Entry QR code. Show this to the door staff." className={`size-full ${stale ? "blur-md" : ""}`} />
        ) : (
          <div className="size-full animate-pulse rounded-sm bg-sand" aria-hidden />
        )}
        {stale ? (
          <div className="absolute inset-0 grid place-items-center p-4 text-center">
            <p role="status" className="rounded-sm bg-surface/95 px-3 py-2 text-sm font-medium shadow-pop">Connect to refresh your code</p>
          </div>
        ) : null}
      </div>
      <p className="tabular mt-5 text-center text-lg font-semibold tracking-wide">{code}</p>
      <p className="mt-1 text-center text-xs text-text-secondary">{token && !stale ? `Refreshes automatically · valid for ${secondsLeft}s` : "Waiting for a fresh code"}</p>
      <p className="mt-4 text-center text-xs text-text-secondary">This code refreshes every 45 seconds, which makes a screenshot useless after a minute. Staff also check your name.</p>
    </div>
  );
}
