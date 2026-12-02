import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { StatusBadge } from "@/components/shared/StatusBadge";
import { getSessionUser } from "@/lib/auth/session";
import { listTickets, type TicketDTO } from "@/lib/db/tickets";
import { formatEventWhen } from "@/lib/domain/dates";

export const metadata: Metadata = { title: "My tickets", robots: { index: false } };

function Group({ title, tickets, now }: { title: string; tickets: TicketDTO[]; now: Date }) {
  if (tickets.length === 0) return null;
  return (
    <section aria-label={title} className="mt-8">
      <h2 className="text-xl">{title}</h2>
      <ul className="mt-3 grid gap-3 sm:grid-cols-2">
        {tickets.map((t) => (
          <li key={t.id} className="relative rounded-md border border-sand bg-surface p-4">
            <p className="mb-2"><StatusBadge status={t.event.status === "cancelled" ? "cancelled" : t.status} /></p>
            <h3 className="font-display text-xl font-medium leading-tight">
              <Link href={`/account/tickets/${t.id}`} className="after:absolute after:inset-0">{t.event.title}</Link>
            </h3>
            <p className="mt-1 text-sm text-text-secondary">{formatEventWhen(t.event.startsAt, t.event.endsAt, now)}</p>
            <p className="text-sm text-text-secondary">{t.event.venueName}, {t.event.city}</p>
            <p className="mt-2 text-sm">{t.tier} · <span className="tabular">{t.code}</span></p>
          </li>
        ))}
      </ul>
    </section>
  );
}

async function WalletBody() {
  await connection();
  const user = await getSessionUser();
  if (!user) redirect("/login?next=%2Faccount%2Ftickets");
  const tickets = await listTickets(user.id);
  const now = new Date();
  const live = (t: TicketDTO) => t.status === "valid" && t.event.status !== "cancelled" && Date.parse(t.event.endsAt) >= now.getTime();
  const upcoming = tickets.filter(live);
  const past = tickets.filter((t) => !live(t));

  if (tickets.length === 0) {
    return (
      <div className="mt-8 max-w-md">
        <p className="text-lg">You have no tickets yet.</p>
        <Link href="/explore" className="mt-4 inline-flex min-h-11 items-center rounded-sm bg-terracotta px-4 font-medium text-on-primary hover:brightness-95">Find an event</Link>
      </div>
    );
  }
  return (
    <>
      <Group title="Upcoming" tickets={upcoming} now={now} />
      <Group title="Past and inactive" tickets={past} now={now} />
    </>
  );
}

export default function WalletPage() {
  return (
    <main className="mx-auto w-full max-w-[1100px] flex-1 px-4 py-10 sm:px-6">
      <h1 className="text-4xl">My tickets</h1>
      <p className="mt-2 text-text-secondary">Open a ticket to show its entry code at the door.</p>
      <Suspense fallback={<div className="mt-8 h-40 animate-pulse rounded-md bg-sand" aria-hidden />}>
        <WalletBody />
      </Suspense>
    </main>
  );
}
