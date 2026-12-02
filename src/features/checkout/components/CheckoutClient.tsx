"use client";

import { useRouter } from "next/navigation";
import { useCallback, useState } from "react";
import { Button } from "@/components/ui/button";
import { Countdown } from "./Countdown";
import { PaymentForm } from "./PaymentForm";
import { PromoBox, type AppliedPromo } from "./PromoBox";

/** The interactive half of checkout: the countdown, the card form, and "change selection" (which gives the tickets back). */
export function CheckoutClient({ holdId, slug, expiresAt, serverNow, totalCents, promoEnabled = false }: {
  holdId: string; slug: string; expiresAt: string; serverNow: string; totalCents: number; promoEnabled?: boolean;
}) {
  const [promo, setPromo] = useState<AppliedPromo | null>(null);
  const router = useRouter();
  const [ended, setEnded] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [leaveError, setLeaveError] = useState<string | null>(null);
  const onExpire = useCallback(() => setEnded(true), []);

  async function changeSelection() {
    setLeaving(true);
    setLeaveError(null);
    try {
      const res = await fetch(`/api/holds/${holdId}`, { method: "DELETE" });
      if (res.ok || res.status === 404) { router.push(`/events/${slug}`); return; }
      const body = await res.json().catch(() => null);
      setLeaveError(body?.error?.code === "payment_in_progress" ? "A payment is in progress, so the tickets cannot be given back yet." : "We could not release your tickets. Try again.");
    } catch {
      setLeaveError("We could not reach the server. Try again.");
    } finally {
      setLeaving(false);
    }
  }

  return (
    <div className="space-y-5">
      <Countdown expiresAt={expiresAt} serverNow={serverNow} onExpire={onExpire} />
      {ended ? (
        <div role="alert" className="rounded-md border border-danger bg-surface p-4">
          <p className="font-medium">Your hold has ended.</p>
          <p className="mt-1 text-sm text-text-secondary">The tickets went back on sale. If a payment was already started it will still be confirmed.</p>
          <a href={`/events/${slug}`} className="mt-3 inline-flex min-h-11 items-center font-medium underline underline-offset-4">Choose your tickets again</a>
        </div>
      ) : null}
      {promoEnabled ? <PromoBox holdId={holdId} applied={promo} onApplied={setPromo} /> : null}
      <PaymentForm
        prepare={{ kind: "create_order", holdId }}
        promo={promo?.code}
        totalCents={promo ? promo.totalCents : totalCents}
        expiredHref={`/events/${slug}`}
        onSubmitted={(orderId) => router.push(`/account/orders/${orderId}`)}
      />
      <div className="border-t border-sand pt-4">
        <Button variant="tertiary" onClick={changeSelection} disabled={leaving} className="px-0 underline">
          {leaving ? "Giving the tickets back…" : "Change selection"}
        </Button>
        {leaveError ? <p role="alert" className="mt-1 text-sm font-medium text-danger">{leaveError}</p> : null}
      </div>
    </div>
  );
}
