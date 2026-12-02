import Link from "next/link";
import { EventCard } from "@/components/shared/EventCard";
import { getHomeFeed } from "@/lib/db/featured";

/** The home feed. Reads the live catalog, so it streams in behind a skeleton instead of being baked into the shell. */
export async function HomeFeed({ now }: { now: Date }) {
  const { hero, featured, collections } = await getHomeFeed(now);
  if (!hero) {
    return (
      <div className="mt-10 rounded-md border border-sand bg-surface p-10 text-center">
        <p className="text-lg">Nothing is on sale yet.</p>
        <p className="mt-1 text-sm text-text-secondary">Check back soon.</p>
      </div>
    );
  }
  return (
    <>
      <section aria-label="Featured" className="mt-8">
        <EventCard event={hero} now={now} variant="featured" priority />
        {featured.length > 0 ? (
          <ul className="mt-6 grid gap-6 sm:grid-cols-2">
            {featured.map((e) => (
              <li key={e.id} className="flex"><EventCard event={e} now={now} variant="compact" className="w-full" /></li>
            ))}
          </ul>
        ) : null}
      </section>

      {collections.map((c) => (
        <section key={c.id} aria-labelledby={`rail-${c.id}`} className="mt-14">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div>
              <h2 id={`rail-${c.id}`} className="text-2xl">{c.title}</h2>
              {c.blurb ? <p className="text-sm text-text-secondary">{c.blurb}</p> : null}
            </div>
            <Link href={c.href} className="min-h-11 content-center text-sm font-medium text-lapis underline-offset-4 hover:underline">See all<span className="sr-only"> in {c.title}</span></Link>
          </div>
          {/* A rail scrolls sideways on a phone and becomes a grid on larger screens */}
          <ul className="mt-5 flex snap-x snap-mandatory gap-5 overflow-x-auto pb-3 sm:grid sm:grid-cols-2 sm:overflow-visible lg:grid-cols-3" tabIndex={0} aria-label={`${c.title}, scrollable`}>
            {c.events.slice(0, 6).map((e) => (
              <li key={e.id} className="flex w-[78%] shrink-0 snap-start sm:w-auto"><EventCard event={e} now={now} className="w-full" /></li>
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}

export function HomeSkeleton() {
  return (
    <div aria-hidden className="mt-8 space-y-10">
      <div className="h-80 animate-pulse rounded-md bg-sand" />
      <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: 3 }, (_, i) => <div key={i} className="h-72 animate-pulse rounded-md bg-sand" />)}
      </div>
    </div>
  );
}
