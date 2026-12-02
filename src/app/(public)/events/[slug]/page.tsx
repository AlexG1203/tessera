import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { CoverImage } from "@/components/shared/CoverImage";
import { StatusBadge } from "@/components/shared/StatusBadge";
import { RefCapture } from "@/features/event/components/RefCapture";
import { TicketPicker } from "@/features/event/components/TicketPicker";
import { getEnv } from "@/lib/config/env";
import { getEventBySlug } from "@/lib/db/event-detail";
import { formatDay, formatEventWhen, formatTime } from "@/lib/domain/dates";

const CATEGORY: Record<string, string> = { festival: "Festival", concert: "Concert", club: "Club night", conference: "Conference", sports: "Sports", culture: "Culture" };
const REFUND: Record<string, string> = {
  none: "Tickets for this event are not refundable.",
  until_7_days_before: "Refundable up to 7 days before the event starts.",
  until_start: "Refundable until the event starts.",
};

/** The line under the venue name: the street address and the city, each said once (an address may already contain either). */
function venueLine(v: { name: string; city: string; address: string | null }): string {
  let street = (v.address ?? "").trim();
  if (street.toLowerCase().startsWith(v.name.toLowerCase())) street = street.slice(v.name.length).replace(/^[\s,]+/, "");
  if (!street) return v.city;
  return street.toLowerCase().includes(v.city.toLowerCase()) ? street : `${street}, ${v.city}`;
}

export async function generateMetadata({ params }: PageProps<"/events/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  const e = await getEventBySlug(slug);
  return e ? { title: e.title, description: e.summary ?? undefined } : { title: "Event not found" };
}

async function EventBody({ params, searchParams }: PageProps<"/events/[slug]">) {
  await connection(); // availability is live: never a cached snapshot
  const [{ slug }, sp] = await Promise.all([params, searchParams]);
  const e = await getEventBySlug(slug);
  if (!e) notFound();

  const now = new Date(e.serverNow);
  const tierParam = typeof sp.tier === "string" ? sp.tier : undefined;
  const qtyParam = typeof sp.qty === "string" && /^\d{1,2}$/.test(sp.qty) ? Number(sp.qty) : undefined;
  const holdMinutes = Math.max(1, Math.round(getEnv().HOLD_SECONDS_CHECKOUT / 60));
  const showLineupTimes = e.lineup.some((p) => p.slotStart);

  return (
    <>
      <div className="relative">
        <CoverImage title={e.title} src={e.coverUrl} priority className="h-36 w-full sm:h-48 lg:h-56" sizes="100vw" />
      </div>
      <div className="mx-auto grid w-full max-w-[1200px] gap-10 px-4 py-8 sm:px-6 lg:grid-cols-[1fr_24rem]">
        <article>
          <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-text-secondary">
            <span>{CATEGORY[e.category] ?? e.category}</span>
            {e.status === "cancelled" ? <StatusBadge status="cancelled" label="Cancelled" /> : null}
            {e.status === "completed" ? <StatusBadge status="completed" /> : null}
            {e.saleState === "sold_out" ? <StatusBadge status="sold_out" /> : null}
          </p>
          <h1 className="mt-2 text-4xl leading-tight sm:text-5xl">{e.title}</h1>
          {e.summary ? <p className="mt-3 max-w-2xl text-lg text-text-secondary">{e.summary}</p> : null}
          {e.saleState === "on_sale" ? (
            <a href="#tickets" className="mt-4 inline-flex min-h-11 items-center rounded-sm bg-terracotta px-4 font-medium text-on-primary hover:brightness-95 lg:hidden">
              Jump to tickets
            </a>
          ) : null}

          <dl className="mt-6 grid gap-4 sm:grid-cols-2">
            <div>
              <dt className="text-sm font-medium text-text-secondary">When</dt>
              <dd className="mt-0.5 font-medium">{formatEventWhen(e.startsAt, e.endsAt, now)}</dd>
              {e.doorsAt ? <dd className="text-sm text-text-secondary">Doors {formatTime(e.doorsAt)}</dd> : null}
            </div>
            <div>
              <dt className="text-sm font-medium text-text-secondary">Where</dt>
              <dd className="mt-0.5 font-medium">{e.venue.name}</dd>
              <dd className="text-sm text-text-secondary">{venueLine(e.venue)}</dd>
            </div>
            {e.ageMin ? (
              <div>
                <dt className="text-sm font-medium text-text-secondary">Age</dt>
                <dd className="mt-0.5 font-medium">{e.ageMin}+</dd>
              </div>
            ) : null}
            <div>
              <dt className="text-sm font-medium text-text-secondary">Refunds</dt>
              <dd className="mt-0.5">{REFUND[e.refundPolicy]}</dd>
            </div>
          </dl>

          {e.description ? (
            <section aria-labelledby="about" className="mt-10">
              <h2 id="about" className="text-2xl">About</h2>
              <div className="mt-3 max-w-2xl space-y-3 leading-relaxed">
                {e.description.split(/\n{2,}/).map((p, i) => <p key={i}>{p}</p>)}
              </div>
            </section>
          ) : null}

          {e.lineup.length > 0 ? (
            <section aria-labelledby="lineup" className="mt-10">
              <h2 id="lineup" className="text-2xl">{e.category === "conference" ? "Speakers" : "Lineup"}</h2>
              <ul className="mt-3 divide-y divide-sand rounded-md border border-sand bg-surface">
                {e.lineup.map((p) => (
                  <li key={p.name} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4 py-3">
                    <span>
                      <span className={p.headliner ? "text-lg font-semibold" : "font-medium"}>{p.name}</span>
                      {p.role ? <span className="ml-2 text-sm text-text-secondary">{p.role}</span> : null}
                    </span>
                    {showLineupTimes && p.slotStart ? (
                      <span className="tabular text-sm text-text-secondary">{formatDay(p.slotStart, now)} · {formatTime(p.slotStart)}</span>
                    ) : null}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {e.faq.length > 0 ? (
            <section aria-labelledby="faq" className="mt-10">
              <h2 id="faq" className="text-2xl">Good to know</h2>
              <div className="mt-3 divide-y divide-sand rounded-md border border-sand bg-surface">
                {e.faq.map((f, i) => (
                  <details key={i} className="group px-4 py-3">
                    <summary className="min-h-11 cursor-pointer content-center font-medium">{f.q}</summary>
                    <p className="mt-2 text-text-secondary">{f.a}</p>
                  </details>
                ))}
              </div>
            </section>
          ) : null}

          <p className="mt-10 text-sm text-text-secondary">
            Organised by{" "}
            {getEnv().FEATURE_ORG_PAGE ? <Link href={`/o/${e.organizer.slug}`} className="font-medium text-ink underline underline-offset-4">{e.organizer.name}</Link> : <span className="font-medium text-ink">{e.organizer.name}</span>}
          </p>
        </article>

        <aside id="tickets" aria-label="Buy tickets" className="scroll-mt-4 lg:sticky lg:top-6 lg:self-start">
          {getEnv().FEATURE_REFERRAL ? <RefCapture /> : null}
          <TicketPicker
            slug={e.slug}
            eventId={e.id}
            tiers={e.tiers}
            saleState={e.saleState}
            initialTier={tierParam}
            initialQty={qtyParam}
            holdMinutes={holdMinutes}
          />
        </aside>
      </div>
    </>
  );
}

/**
 * What shows while the event streams in. It copies the REAL page's skeleton (cover banner, heading, facts, the ticket panel in its
 * own column) at about the same heights, so when the content arrives nothing below it jumps. A short placeholder made the footer
 * move by 0.11 of the screen (Lighthouse CLS); this keeps it still.
 */
function EventSkeleton() {
  const bar = "animate-pulse rounded-sm bg-sand";
  return (
    <div aria-hidden>
      <div className="h-36 w-full animate-pulse bg-sand sm:h-48 lg:h-56" />
      <div className="mx-auto grid w-full max-w-[1200px] gap-10 px-4 py-8 sm:px-6 lg:grid-cols-[1fr_24rem]">
        <div>
          <div className={`${bar} h-4 w-24`} />
          <div className={`${bar} mt-3 h-14 w-3/4`} />
          <div className={`${bar} mt-4 h-6 w-2/3`} />
          <div className="mt-6 grid gap-4 sm:grid-cols-2">{[0, 1, 2, 3].map((i) => <div key={i} className={`${bar} h-14`} />)}</div>
          <div className={`${bar} mt-10 h-8 w-32`} />
          <div className={`${bar} mt-3 h-24 w-full`} />
          <div className={`${bar} mt-10 h-8 w-32`} />
          <div className={`${bar} mt-3 h-40 w-full`} />
        </div>
        <div className={`${bar} h-[28rem]`} />
      </div>
      <p className="sr-only" role="status">Loading event</p>
    </div>
  );
}

export default function EventPage(props: PageProps<"/events/[slug]">) {
  return (
    <main className="flex-1">
      <Suspense fallback={<EventSkeleton />}>
        <EventBody {...props} />
      </Suspense>
    </main>
  );
}
