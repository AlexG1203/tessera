import Link from "next/link";
import { formatEventWhen } from "@/lib/domain/dates";
import { formatEuro } from "@/lib/domain/pricing";
import type { EventCardDTO } from "@/lib/db/events";
import { cn } from "@/lib/utils";
import { CoverImage } from "./CoverImage";
import { StatusBadge } from "./StatusBadge";

const CATEGORY: Record<string, string> = { festival: "Festival", concert: "Concert", club: "Club night", conference: "Conference", sports: "Sports", culture: "Culture" };

/**
 * One event in a grid. The whole card is a single link (title is the link text). Honest availability: it says what a
 * visitor can actually buy now, "Sold out" when nothing is left, and "Few left" only when the cheapest ticket is nearly gone.
 * `reasons` is the Ask Tessera line: built only from fields that matched (never from model text).
 */
export function EventCard({ event, reasons, now, priority, variant = "standard", className }: {
  event: EventCardDTO;
  reasons?: string[];
  now?: Date;
  priority?: boolean;
  variant?: "standard" | "compact" | "featured";
  className?: string;
}) {
  const few = !event.soldOut && event.cheapestTierLeft !== null && event.cheapestTierLeft <= 25;
  return (
    <article className={cn("group relative flex flex-col overflow-hidden rounded-md border border-sand bg-surface", variant === "featured" && "md:flex-row", className)}>
      <div className={cn("overflow-hidden", variant === "featured" ? "md:w-3/5" : "")}>
        <CoverImage title={event.title} src={event.coverUrl} priority={priority} className={cn("w-full transition-transform duration-200 ease-out group-hover:scale-[1.03]", variant === "compact" ? "aspect-[16/7]" : variant === "featured" ? "aspect-[16/10] md:aspect-auto md:h-full md:min-h-80" : "aspect-[4/3]")} />
      </div>
      <div className={cn("flex flex-1 flex-col gap-2 p-4", variant === "featured" && "md:w-2/5 md:justify-center md:p-8")}>
        <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-text-secondary">
          <span>{CATEGORY[event.category] ?? event.category}</span>
          {event.soldOut ? <StatusBadge status="sold_out" /> : few ? <span className="rounded-pill border border-warning px-2 py-0.5 font-semibold text-warning">Few left</span> : null}
        </div>
        <h3 className={cn("font-display font-medium leading-tight", variant === "featured" ? "text-3xl md:text-4xl" : "text-xl")}>
          <Link href={`/events/${event.slug}`} className="after:absolute after:inset-0 focus-visible:outline-offset-4">
            {event.title}
          </Link>
        </h3>
        <p className="text-sm text-text-secondary">{formatEventWhen(event.startsAt, event.endsAt, now)}</p>
        <p className="text-sm text-text-secondary">
          {event.venueName}, {event.city}
        </p>
        {reasons && reasons.length > 0 ? <p className="text-sm text-ink">{reasons.join(" · ")}</p> : null}
        <p className="mt-auto pt-2 text-base font-semibold">
          {event.soldOut ? (
            <span className="text-text-secondary">Sold out</span>
          ) : event.fromAllInCents !== null ? (
            <>
              <span className="text-sm font-normal text-text-secondary">From </span>
              <span className="tabular">{formatEuro(event.fromAllInCents)}</span>
            </>
          ) : (
            <span className="text-text-secondary">Not on sale</span>
          )}
        </p>
      </div>
    </article>
  );
}

export function EventCardSkeleton({ className }: { className?: string }) {
  return (
    <div aria-hidden className={cn("overflow-hidden rounded-md border border-sand bg-surface", className)}>
      <div className="aspect-[4/3] animate-pulse bg-sand" />
      <div className="space-y-3 p-4">
        <div className="h-3 w-1/3 animate-pulse rounded-sm bg-sand" />
        <div className="h-6 w-4/5 animate-pulse rounded-sm bg-sand" />
        <div className="h-3 w-1/2 animate-pulse rounded-sm bg-sand" />
        <div className="h-4 w-1/4 animate-pulse rounded-sm bg-sand" />
      </div>
    </div>
  );
}
