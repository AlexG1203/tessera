import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { Money } from "@/components/shared/Money";
import { CheckoutClient } from "@/features/checkout/components/CheckoutClient";
import { getSessionUser } from "@/lib/auth/session";
import { getCheckout } from "@/lib/db/checkout";
import { formatEventWhen } from "@/lib/domain/dates";

export const metadata: Metadata = { title: "Checkout", robots: { index: false } };

function Ended({ slug }: { slug: string }) {
  return (
    <div className="mx-auto max-w-xl py-16">
      <h1 className="text-3xl">This checkout has ended.</h1>
      <p className="mt-3 text-text-secondary">The hold on your tickets is over, or it was never yours. Nothing was charged.</p>
      <Link href={`/events/${slug}`} className="mt-6 inline-flex min-h-11 items-center rounded-sm bg-terracotta px-4 font-medium text-on-primary hover:brightness-95">
        Choose your tickets again
      </Link>
    </div>
  );
}

async function CheckoutBody({ params, searchParams }: PageProps<"/events/[slug]/checkout">) {
  await connection();
  const [{ slug }, sp] = await Promise.all([params, searchParams]);
  const user = await getSessionUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(`/events/${slug}`)}`); // the proxy normally catches this first
  const holdId = typeof sp.hold === "string" ? sp.hold : "";
  const c = await getCheckout(user.id, holdId, slug);
  if (!c) return <Ended slug={slug} />;
  if (c.orderId) redirect(`/account/orders/${c.orderId}`); // a refresh in the middle of checkout: carry on with the order

  const now = new Date(c.serverNow);
  return (
    <div className="grid gap-10 lg:grid-cols-[1fr_24rem]">
      <section aria-labelledby="pay-h">
        <h1 id="pay-h" className="text-3xl">Checkout</h1>
        <p className="mt-2 text-text-secondary">One step left. Your tickets are held while you pay.</p>
        <div className="mt-6">
          <CheckoutClient holdId={c.holdId} slug={c.event.slug} expiresAt={c.expiresAt} serverNow={c.serverNow} totalCents={c.totalCents} />
        </div>
      </section>
      <aside aria-labelledby="sum-h" className="lg:order-last">
        <div className="rounded-md border border-sand bg-white p-5">
          <h2 id="sum-h" className="text-xl">Order summary</h2>
          <p className="mt-3 font-display text-lg font-medium leading-snug">{c.event.title}</p>
          <p className="text-sm text-text-secondary">{formatEventWhen(c.event.startsAt, c.event.endsAt, now)}</p>
          <p className="text-sm text-text-secondary">{c.event.venueName}, {c.event.city}</p>
          <dl className="mt-4 space-y-2 border-t border-sand pt-4 text-sm">
            <div className="flex justify-between gap-3"><dt>{c.quantity} × {c.tier.name}</dt><dd><Money cents={c.subtotalCents} /></dd></div>
            <div className="flex justify-between gap-3"><dt>Service fees</dt><dd><Money cents={c.feesCents} /></dd></div>
            <div className="flex justify-between gap-3 border-t border-sand pt-3 text-lg font-semibold"><dt>Total</dt><dd><Money cents={c.totalCents} /></dd></div>
          </dl>
          <p className="mt-3 text-xs text-text-secondary">The total you see is the total you pay. The final amount is confirmed by our server when your order is created.</p>
        </div>
      </aside>
    </div>
  );
}

export default function CheckoutPage(props: PageProps<"/events/[slug]/checkout">) {
  return (
    <main className="mx-auto w-full max-w-[1100px] flex-1 px-4 py-10 sm:px-6">
      <Suspense fallback={<div className="h-64 animate-pulse rounded-md bg-sand" aria-hidden />}>
        <CheckoutBody {...props} />
      </Suspense>
    </main>
  );
}
