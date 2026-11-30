import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { StatusBadge } from "@/components/shared/StatusBadge";
import { LivingTicket } from "@/features/wallet/components/LivingTicket";
import { getSessionUser } from "@/lib/auth/session";
import { getTicket } from "@/lib/db/tickets";
import { formatEventWhen } from "@/lib/domain/dates";

export const metadata: Metadata = { title: "Your ticket", robots: { index: false } };

async function TicketBody({ params }: PageProps<"/account/tickets/[id]">) {
  await connection();
  const { id } = await params;
  const user = await getSessionUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(`/account/tickets/${id}`)}`);
  const t = await getTicket(user.id, id);
  if (!t) notFound(); // a foreign ticket reads exactly like a missing one

  const effective = t.event.status === "cancelled" ? "cancelled" : t.status;
  return (
    <div className="mx-auto max-w-md">
      <Link href="/account/tickets" className="inline-flex min-h-11 items-center text-sm font-medium underline underline-offset-4">All tickets</Link>
      <p className="mt-2"><StatusBadge status={effective} /></p>
      <h1 className="mt-2 text-3xl leading-tight">{t.event.title}</h1>
      <p className="mt-1 text-text-secondary">{formatEventWhen(t.event.startsAt, t.event.endsAt)}</p>
      <p className="text-text-secondary">{t.event.venueName}, {t.event.city}</p>
      <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
        <div><dt className="text-text-secondary">Ticket</dt><dd className="font-medium">{t.tier}</dd></div>
        <div><dt className="text-text-secondary">Holder</dt><dd className="font-medium">{t.attendeeName}</dd></div>
      </dl>
      <div className="mt-6">
        <LivingTicket ticketId={t.id} code={t.code} initialStatus={t.event.status === "cancelled" ? "cancelled" : t.status} />
      </div>
      <p className="mt-6 text-sm text-text-secondary">
        <Link href={`/account/orders/${t.orderId}`} className="underline underline-offset-4">View the order</Link>
      </p>
    </div>
  );
}

export default function TicketPage(props: PageProps<"/account/tickets/[id]">) {
  return (
    <main className="mx-auto w-full max-w-[1100px] flex-1 px-4 py-8 sm:px-6">
      <Suspense fallback={<div className="mx-auto h-96 max-w-md animate-pulse rounded-md bg-sand" aria-hidden />}>
        <TicketBody {...props} />
      </Suspense>
    </main>
  );
}
