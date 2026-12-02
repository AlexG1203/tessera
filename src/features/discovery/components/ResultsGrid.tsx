import Link from "next/link";
import { EventCard } from "@/components/shared/EventCard";
import { searchEvents } from "@/lib/db/events";
import { filtersToSearchParams, parseFilters, type EventFilters } from "@/lib/schemas/events-query";
import { formatEventWhen, formatRange } from "@/lib/domain/dates";
import { formatEuro } from "@/lib/domain/pricing";
import { getEventPoints } from "@/lib/db/event-points";
import { MapView } from "./MapView";

/** The result grid for the current filters. Streams in behind a skeleton; reads the live catalog, never a cached copy. */
export async function ResultsGrid({ searchParams, now, mapEnabled = false }: { searchParams: Record<string, string | string[] | undefined>; now: Date; mapEnabled?: boolean }) {
  const filters = parseFilters(searchParams);
  const { items, total, page, pageCount } = await searchEvents({ filters });
  const showMap = mapEnabled && searchParams.view === "map";
  const viewQs = showMap ? "view=map" : "";
  const withView = (qs: string) => [qs, viewQs].filter(Boolean).join("&");
  const pageHref = (n: number) => {
    const qs = withView(filtersToSearchParams({ ...filters, page: n }).toString());
    return qs ? `/explore?${qs}` : "/explore";
  };
  const viewHref = (view: "list" | "map") => {
    const qs = [filtersToSearchParams({ ...filters, page: 1 }).toString(), view === "map" ? "view=map" : ""].filter(Boolean).join("&");
    return qs ? `/explore?${qs}` : "/explore";
  };
  // the map shows exactly the events of THIS page of the list (the same ids), so list and map can never disagree
  const points = showMap ? await getEventPoints(items.map((e) => e.id)) : [];
  const byId = new Map(items.map((e) => [e.id, e]));
  const mapEvents = points.flatMap((p) => {
    const e = byId.get(p.eventId);
    return e ? [{ id: e.id, slug: e.slug, title: e.title, when: formatEventWhen(e.startsAt, e.endsAt, now), price: e.fromAllInCents === null ? null : formatEuro(e.fromAllInCents), venue: p.venueName, city: p.city, lat: p.lat, lng: p.lng }] : [];
  });

  return (
    <section aria-labelledby="results-heading">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="results-heading" className="text-xl">
          {total === 0 ? "No events" : total === 1 ? "1 event" : `${total} events`}
        </h2>
        <ActiveSummary filters={filters} />
      </div>
      {mapEnabled ? (
        <nav aria-label="View" className="mt-3 flex gap-2 text-sm">
          <Link href={viewHref("list")} aria-current={showMap ? undefined : "page"} className={`min-h-10 content-center rounded-sm border px-3 font-medium ${showMap ? "border-sand hover:bg-sand" : "border-ink bg-ink text-paper"}`}>List</Link>
          <Link href={viewHref("map")} aria-current={showMap ? "page" : undefined} className={`min-h-10 content-center rounded-sm border px-3 font-medium ${showMap ? "border-ink bg-ink text-paper" : "border-sand hover:bg-sand"}`}>Map</Link>
        </nav>
      ) : null}
      {/* The count is announced to screen readers whenever the filters change */}
      <p className="sr-only" role="status" aria-live="polite">{total} {total === 1 ? "event" : "events"} found</p>

      {showMap && mapEvents.length > 0 ? <div className="mt-6"><MapView events={mapEvents} /><p className="mt-2 text-sm text-text-secondary">{mapEvents.length} of {items.length} events on this page have a place on the map. The list below has all of them.</p></div> : null}
      {total === 0 ? (
        <EmptyResults filters={filters} />
      ) : (
        <ul className="mt-6 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {items.map((e, i) => (
            <li key={e.id} className="flex">
              <EventCard event={e} now={now} priority={i < 3} className="w-full" />
            </li>
          ))}
        </ul>
      )}

      {pageCount > 1 ? (
        <nav aria-label="Pages" className="mt-10 flex items-center justify-between gap-4">
          {page > 1 ? <Link className="min-h-11 content-center rounded-sm border border-control px-4 font-medium hover:bg-sand" href={pageHref(page - 1)}>Previous</Link> : <span />}
          <span className="text-sm text-text-secondary">Page {page} of {pageCount}</span>
          {page < pageCount ? <Link className="min-h-11 content-center rounded-sm border border-control px-4 font-medium hover:bg-sand" href={pageHref(page + 1)}>Next</Link> : <span />}
        </nav>
      ) : null}
    </section>
  );
}

function ActiveSummary({ filters }: { filters: EventFilters }) {
  const parts = [
    ...filters.categories, ...filters.cities, ...filters.tags,
    ...(filters.from || filters.to ? [formatRange(filters.from, filters.to)] : []),
    ...(filters.maxPriceCents !== undefined ? [`up to €${filters.maxPriceCents / 100}`] : []),
    ...(filters.family ? ["family-friendly"] : []),
  ];
  return parts.length ? <p className="text-sm text-text-secondary">{parts.join(" · ")}</p> : null;
}

/** One sentence, one action (blueprint section 9). Offers the single most useful widening. */
function EmptyResults({ filters }: { filters: EventFilters }) {
  const has = (...k: Array<keyof EventFilters>) => k.some((x) => { const v = filters[x]; return Array.isArray(v) ? v.length > 0 : v !== undefined && v !== false; });
  const action = has("from", "to")
    ? { label: "Clear the dates", drop: { from: undefined, to: undefined } }
    : has("maxPriceCents") ? { label: "Remove the price limit", drop: { maxPriceCents: undefined } }
    : has("cities") ? { label: "Show every city", drop: { cities: [] } }
    : { label: "Clear all filters", drop: null };
  const next = action.drop === null ? "/explore" : (() => { const qs = filtersToSearchParams({ ...filters, ...action.drop, page: 1 }).toString(); return qs ? `/explore?${qs}` : "/explore"; })();
  return (
    <div className="mt-8 rounded-md border border-sand bg-surface p-8 text-center">
      <p className="text-lg">No events match those filters.</p>
      <p className="mt-1 text-sm text-text-secondary">Try widening your search.</p>
      <Link href={next} className="mt-5 inline-flex min-h-11 items-center rounded-sm bg-terracotta px-4 font-medium text-on-primary hover:brightness-95">{action.label}</Link>
    </div>
  );
}

export function ResultsSkeleton() {
  return (
    <div aria-hidden className="mt-6 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
      {Array.from({ length: 6 }, (_, i) => (
        <div key={i} className="overflow-hidden rounded-md border border-sand bg-surface">
          <div className="aspect-[4/3] animate-pulse bg-sand" />
          <div className="space-y-3 p-4">
            <div className="h-3 w-1/3 animate-pulse rounded-sm bg-sand" />
            <div className="h-6 w-4/5 animate-pulse rounded-sm bg-sand" />
            <div className="h-3 w-1/2 animate-pulse rounded-sm bg-sand" />
          </div>
        </div>
      ))}
    </div>
  );
}
