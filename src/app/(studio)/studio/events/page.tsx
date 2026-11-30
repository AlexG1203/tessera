import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { StatusBadge } from "@/components/shared/StatusBadge";
import { NewEventButton } from "@/features/studio/components/NewEventButton";
import { formatDay } from "@/lib/domain/dates";
import { getStudioContext } from "@/lib/studio/context";
import { listOrgEvents } from "@/lib/studio/queries";

export const metadata: Metadata = { title: "Studio events", robots: { index: false } };

async function EventsBody({ searchParams }: { searchParams: PageProps<"/studio/events">["searchParams"] }) {
  await connection();
  const sp = await searchParams;
  const ctx = await getStudioContext(typeof sp.org === "string" ? sp.org : undefined, "/studio/events");
  const events = await listOrgEvents(ctx.org.id);
  const orgQs = sp.org ? `?org=${ctx.org.id}` : "";
  const now = new Date();
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl">Events</h1>
        {ctx.canWrite ? <NewEventButton orgId={ctx.org.id} /> : <p className="text-sm text-text-secondary">View only</p>}
      </div>
      {events.length === 0 ? (
        <p className="mt-6 rounded-md border border-studio-border bg-studio-panel p-6 text-sm">
          {ctx.canWrite ? "No events yet. Create your first event to start selling tickets." : "No events yet."}
        </p>
      ) : (
        <div tabIndex={0} role="region" aria-label="Events, scrollable" className="focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-lapis mt-4 overflow-x-auto rounded-md border border-studio-border bg-studio-panel">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-studio-border text-xs text-text-secondary">
              <tr><th scope="col" className="px-4 py-2">Event</th><th scope="col" className="px-2 py-2">Date</th><th scope="col" className="px-2 py-2">Venue</th><th scope="col" className="px-2 py-2 text-right">Sold</th><th scope="col" className="px-4 py-2">Status</th></tr>
            </thead>
            <tbody className="divide-y divide-studio-border">
              {events.map((e) => (
                <tr key={e.id}>
                  <td className="px-4 py-2"><Link href={`/studio/events/${e.id}${orgQs}`} className="font-medium hover:underline">{e.title}</Link></td>
                  <td className="px-2 py-2">{e.starts_at ? formatDay(e.starts_at, now) : "Not set"}</td>
                  <td className="px-2 py-2">{e.venue ? `${e.venue}, ${e.city}` : "Not set"}</td>
                  <td className="tabular px-2 py-2 text-right">{e.sold.toLocaleString("en")} / {e.active_total.toLocaleString("en")}</td>
                  <td className="px-4 py-2"><StatusBadge status={e.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

export default function StudioEventsPage(props: PageProps<"/studio/events">) {
  return (
    <Suspense fallback={<div className="h-40 animate-pulse rounded-md bg-studio-border" aria-hidden />}>
      <EventsBody searchParams={props.searchParams} />
    </Suspense>
  );
}
