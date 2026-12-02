"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Money } from "@/components/shared/Money";
import { Button } from "@/components/ui/button";
import { CrewPlanDialog } from "./CrewPlanDialog";
import { formatDay, formatTime } from "@/lib/domain/dates";
import type { TierDTO } from "@/lib/db/event-detail";
import { cn } from "@/lib/utils";

const WHY: Record<Exclude<TierDTO["state"], "available">, string> = {
  sold_out: "Sold out",
  not_started: "Not on sale yet",
  ended: "Sale ended",
  off_sale: "Not on sale",
};

function tierNote(t: TierDTO): string {
  // Live availability is always shown (blueprint scenario 1, step 3); a nearly sold-out tier is only worded more urgently.
  if (t.state === "available") return t.available <= 10 ? `Only ${t.available} left` : `${t.available.toLocaleString("en")} left`;
  if (t.state === "not_started" && t.saleStartsAt) return `On sale ${formatDay(t.saleStartsAt)} at ${formatTime(t.saleStartsAt)}`;
  return WHY[t.state];
}

/**
 * Tier cards, quantity stepper and the "Get tickets" action (F3 start). The choice is mirrored to the URL
 * (?tier=...&qty=...) with replaceState, so signing in and coming back restores it. The server decides everything that
 * matters (price, availability, limits); this component only asks and reports what the server answered.
 */
export function TicketPicker({ slug, eventId, tiers, saleState, initialTier, initialQty, holdMinutes }: {
  slug: string;
  eventId: string;
  holdMinutes: number;
  tiers: TierDTO[];
  saleState: "on_sale" | "sold_out" | "off_sale" | "ended" | "cancelled";
  initialTier?: string;
  initialQty?: number;
}) {
  const router = useRouter();
  const groupId = useId();
  const buyable = useMemo(() => tiers.filter((t) => t.state === "available"), [tiers]);
  const first = buyable.find((t) => t.id === initialTier) ?? buyable[0];
  const [tierId, setTierId] = useState<string | undefined>(first?.id);
  const tier = tiers.find((t) => t.id === tierId && t.state === "available") ?? buyable[0];
  const max = tier ? Math.max(1, Math.min(tier.perOrderMax, tier.available)) : 1;
  const [qty, setQty] = useState(() => Math.min(Math.max(initialQty ?? 1, 1), max));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const live = useRef<HTMLParagraphElement>(null);

  // availability moved under us (a refresh after a failed hold): keep the quantity inside what is possible
  const q = Math.min(qty, max);

  useEffect(() => {
    if (!tier) return;
    const u = new URL(window.location.href);
    u.searchParams.set("tier", tier.id);
    u.searchParams.set("qty", String(q));
    window.history.replaceState(null, "", u);
  }, [tier, q]);

  if (saleState !== "on_sale" || !tier) {
    const text =
      saleState === "cancelled" ? "This event was cancelled." :
      saleState === "ended" ? "This event has ended." :
      saleState === "sold_out" ? "This event is sold out." : "Tickets are not on sale right now.";
    return (
      <section aria-labelledby={`${groupId}-h`} className="rounded-md border border-sand bg-surface p-5">
        <h2 id={`${groupId}-h`} className="text-xl">Tickets</h2>
        <p className="mt-3 font-medium">{text}</p>
        {tiers.length > 0 ? (
          <ul className="mt-4 divide-y divide-sand text-sm">
            {tiers.map((t) => (
              <li key={t.id} className="flex items-center justify-between gap-3 py-2">
                <span>{t.name}</span>
                <span className="text-text-secondary">{t.state === "available" ? "" : WHY[t.state]}</span>
              </li>
            ))}
          </ul>
        ) : null}
      </section>
    );
  }

  const total = tier.allInCents * q;

  async function getTickets() {
    if (!tier) return;
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch("/api/holds", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ticket_type_id: tier.id, quantity: q }),
      });
      if (res.status === 401) {
        const back = `/events/${slug}?tier=${tier.id}&qty=${q}`;
        router.push(`/login?next=${encodeURIComponent(back)}`);
        return;
      }
      const body = (await res.json().catch(() => null)) as { hold_id?: string; error?: { code: string; message: string; details?: { detail?: string } } } | null;
      if (res.ok && body?.hold_id) {
        router.push(`/events/${slug}/checkout?hold=${body.hold_id}`);
        return;
      }
      const code = body?.error?.code;
      if (code === "sold_out") {
        const left = Number(body?.error?.details?.detail);
        setMessage(Number.isFinite(left) && left > 0 ? `Only ${left} left. Choose fewer tickets or another type.` : "Those tickets just sold out. Choose another type.");
        router.refresh();
      } else if (code === "per_order_limit") {
        setMessage(`You can buy up to ${max} of this ticket in one order.`);
      } else if (res.status === 429) {
        setMessage("You are going too fast. Try again in a moment.");
      } else {
        setMessage(body?.error?.message ?? "That did not work. Try again.");
        router.refresh();
      }
    } catch {
      setMessage("We could not reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
      live.current?.focus();
    }
  }

  return (
    <section aria-labelledby={`${groupId}-h`} className="rounded-md border border-sand bg-surface p-5">
      <h2 id={`${groupId}-h`} className="text-xl">Tickets</h2>
      <p className="mt-1 text-sm text-text-secondary">Prices include all fees. The total you see is the total you pay.</p>

      <fieldset className="mt-4 space-y-3">
        <legend className="sr-only">Ticket type</legend>
        {tiers.map((t) => {
          const can = t.state === "available";
          const selected = can && t.id === tier.id;
          const note = tierNote(t);
          return (
            <label
              key={t.id}
              className={cn(
                "flex cursor-pointer items-start gap-3 rounded-md border p-3 transition-colors",
                selected ? "border-control bg-paper" : "border-sand bg-surface",
                !can && "cursor-not-allowed opacity-70",
                "has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-lapis",
              )}
            >
              <input
                type="radio"
                name={`${groupId}-tier`}
                value={t.id}
                checked={selected}
                disabled={!can}
                onChange={() => { setTierId(t.id); setQty((v) => Math.min(v, Math.max(1, Math.min(t.perOrderMax, t.available)))); setMessage(null); }}
                className="mt-1.5 size-4 accent-terracotta"
              />
              <span className="flex-1">
                <span className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <span className="font-medium">{t.name}</span>
                  <span className={cn("text-lg font-semibold", !can && "text-text-secondary line-through")}>
                    <Money cents={t.allInCents} />
                  </span>
                </span>
                {t.description ? <span className="mt-0.5 block text-sm text-text-secondary">{t.description}</span> : null}
                <span className="mt-0.5 block text-xs text-text-secondary">
                  {t.priceCents === 0 ? "Free" : <>Includes <Money cents={t.feeCents} /> fee</>}
                  {note ? <> · <span className={cn("font-medium", can && t.available <= 10 ? "text-warning" : "text-text-secondary")}>{note}</span></> : null}
                </span>
              </span>
            </label>
          );
        })}
      </fieldset>

      <div className="mt-5 flex items-center justify-between gap-4">
        <span id={`${groupId}-qty`} className="font-medium">Quantity</span>
        <div role="group" aria-labelledby={`${groupId}-qty`} className="flex items-center">
          <button
            type="button"
            aria-label="One fewer ticket"
            disabled={q <= 1 || busy}
            onClick={() => { setQty(q - 1); setMessage(null); }}
            className="grid size-11 place-items-center rounded-l-sm border border-control text-xl disabled:opacity-40"
          >
            <span aria-hidden>−</span>
          </button>
          <output aria-live="polite" className="tabular grid h-11 min-w-12 place-items-center border-y border-control px-3 font-semibold">{q}</output>
          <button
            type="button"
            aria-label="One more ticket"
            disabled={q >= max || busy}
            onClick={() => { setQty(q + 1); setMessage(null); }}
            className="grid size-11 place-items-center rounded-r-sm border border-control text-xl disabled:opacity-40"
          >
            <span aria-hidden>+</span>
          </button>
        </div>
      </div>
      {q >= max ? <p className="mt-2 text-right text-xs text-text-secondary">Up to {max} per order</p> : null}

      <div className="mt-5 flex items-baseline justify-between border-t border-sand pt-4">
        <span className="text-text-secondary">{q} × {tier.name}</span>
        <span className="text-2xl font-semibold"><Money cents={total} /></span>
      </div>

      <Button className="mt-4 w-full" onClick={getTickets} disabled={busy} aria-busy={busy}>
        {busy ? "Holding your tickets…" : "Get tickets"}
      </Button>
      <CrewPlanDialog eventId={eventId} tierId={tier.id} tierName={tier.name} max={Math.min(tier.perOrderMax, tier.available)} />
      <p ref={live} tabIndex={-1} role="status" className={cn("mt-3 text-sm outline-none", message ? "font-medium text-danger" : "sr-only")}>
        {message ?? ""}
      </p>
      <p className="mt-3 text-xs text-text-secondary">We hold your tickets for {holdMinutes} {holdMinutes === 1 ? "minute" : "minutes"} while you pay.</p>
    </section>
  );
}
