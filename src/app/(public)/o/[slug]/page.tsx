import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { EventCard } from "@/components/shared/EventCard";
import { getEnv } from "@/lib/config/env";
import { loadOrgPage } from "@/lib/db/org-page";

/** Public organizer page (should-have S2, behind FEATURE_ORG_PAGE): who runs the events, and what they have coming up. */
export const metadata: Metadata = { title: "Organizer", robots: { index: true } };

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("");

async function Body({ params }: PageProps<"/o/[slug]">) {
  await connection();
  if (!getEnv().FEATURE_ORG_PAGE) notFound();
  const { slug } = await params;
  const page = await loadOrgPage(slug);
  if (!page) notFound();
  const { organization: o, events } = page;
  const now = new Date();
  return (
    <>
      <header className="flex items-center gap-4">
        <span aria-hidden className="grid size-16 shrink-0 place-items-center rounded-md bg-ink font-display text-2xl text-paper">{initials(o.name)}</span>
        <div>
          <p className="text-sm font-medium text-text-secondary">Organizer</p>
          <h1 className="text-4xl">{o.name}</h1>
        </div>
      </header>
      {o.description ? <p className="mt-4 max-w-2xl text-text-secondary">{o.description}</p> : null}
      <section aria-labelledby="upcoming-h" className="mt-10">
        <h2 id="upcoming-h" className="text-xl">Upcoming events</h2>
        {events.length === 0 ? (
          <p className="mt-3 text-text-secondary">No upcoming events.</p>
        ) : (
          <ul className="mt-5 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {events.map((e, i) => (
              <li key={e.id} className="flex"><EventCard event={e} now={now} priority={i < 3} className="w-full" /></li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

export default function OrganizerPage(props: PageProps<"/o/[slug]">) {
  return (
    <main className="mx-auto w-full max-w-[1200px] flex-1 px-4 py-10 sm:px-6">
      <Suspense fallback={<div className="h-40 animate-pulse rounded-md bg-sand" aria-hidden />}>
        <Body {...props} />
      </Suspense>
    </main>
  );
}
