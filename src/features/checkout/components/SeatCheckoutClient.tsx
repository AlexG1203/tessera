"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useState } from "react";
import { Countdown } from "./Countdown";
import { PaymentForm } from "./PaymentForm";

/**
 * Paying for one Crew Plan seat. Same card form and payment sequence as a single purchase; the differences are the order (made
 * by the seat endpoint) and the exit: the hold belongs to the whole crew, so there is no "give the tickets back" here, only a way
 * back to the plan.
 */
export function SeatCheckoutClient({ planId, seatId, slug, expiresAt, serverNow, totalCents }: {
  planId: string; seatId: string; slug: string; expiresAt: string; serverNow: string; totalCents: number;
}) {
  const router = useRouter();
  const [ended, setEnded] = useState(false);
  const onExpire = useCallback(() => setEnded(true), []);
  return (
    <div className="space-y-5">
      <Countdown expiresAt={expiresAt} serverNow={serverNow} onExpire={onExpire} label="The crew's seats are held for" />
      {ended ? (
        <div role="alert" className="rounded-md border border-danger bg-surface p-4">
          <p className="font-medium">The plan&apos;s time is up.</p>
          <p className="mt-1 text-sm text-text-secondary">If a payment was already started it will still be confirmed.</p>
        </div>
      ) : null}
      <PaymentForm
        prepare={{ kind: "seat_order", planId, seatId }}
        totalCents={totalCents}
        expiredHref={`/plans/${planId}`}
        onSubmitted={(orderId) => router.push(`/account/orders/${orderId}`)}
      />
      <div className="border-t border-sand pt-4">
        <Link href={`/plans/${planId}`} className="inline-flex min-h-11 items-center font-medium underline underline-offset-4">Back to the plan</Link>
        <span className="sr-only"> for {slug}</span>
      </div>
    </div>
  );
}
