import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { StatusBadge } from "@/components/shared/StatusBadge";
import { Money } from "@/components/shared/Money";
import { SalesChart } from "@/features/studio/components/SalesChart";
import { paceSentence } from "@/lib/domain/pace";
import { formatDay } from "@/lib/domain/dates";
import { getOverview, listOrgEvents } from "@/lib/studio/queries";
import { getStudioContext } from "@/lib/studio/context";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Studio overview", robots: { index: false } };

function Kpi({ label, children, caption }: { label: string; children: React.ReactNode; caption?: string }) {
  return (
    <div className="rounded-md border border-studio-border bg-studio-panel p-4">
      <p className="text-sm text-text-secondary">{label}</p>
      <p className="tabular mt-1 text-2xl font-semibold">{children}</p>
      {caption ? <p className="mt-1 text-xs text-text-secondary">{caption}</p> : null}
    </div>
  );
}

const delta = (now: number, prev: number) => (prev <= 0 ? null : Math.round(((now - prev) / prev) * 100));

async function OverviewBody({ searchParams }: { searchParams: PageProps<"/studio">["searchParams"] }) {
  await connection();
  const sp = await searchParams;
  const ctx = await getStudioContext(typeof sp.org === "string" ? sp.org : undefined, "/studio");
  const [{ overview: o, recent, alerts }, events] = await Promise.all([getOverview(ctx.userId, ctx.org.id), listOrgEvents(ctx.org.id)]);
  const now = new Date(o.server_now);
  const d = delta(o.kpis.revenue_8w_cents, o.kpis.revenue_prev_8w_cents);
  const orgQs = sp.org ? `?org=${ctx.org.id}` : "";

  return (
    <>
      {alerts.needs_manual > 0 ? (
        <p role="alert" className="mb-4 rounded-md border border-warning bg-surface p-3 text-sm font-medium">
          {alerts.needs_manual} {alerts.needs_manual === 1 ? "refund needs" : "refunds need"} manual handling.
        </p>
      ) : null}

      <section aria-label="Key numbers" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi label="Revenue" caption={d === null ? "Gross, fees included" : `Gross, fees included · ${d >= 0 ? "+" : ""}${d}% vs the 8 weeks before`}><Money cents={o.kpis.revenue_cents} /></Kpi>
        <Kpi label="Tickets sold">{o.kpis.tickets_sold.toLocaleString("en")}</Kpi>
        <Kpi label="Orders">{o.kpis.orders.toLocaleString("en")}</Kpi>
        <Kpi label="Average order"><Money cents={o.kpis.avg_order_cents} /></Kpi>
      </section>

      <div className="mt-4 grid gap-4 xl:grid-cols-[1fr_20rem]">
        <SalesChart weeks={o.sales} />
        {o.pace ? (
          <section aria-labelledby="pace-h" className="min-w-0 rounded-md border border-studio-border bg-studio-panel p-4">
            <h2 id="pace-h" className="text-base font-semibold">Sales pace</h2>
            <p className="mt-2 font-medium">{o.pace.title}</p>
            <p className="tabular mt-1 text-2xl font-semibold">{o.pace.sold.toLocaleString("en")} of {o.pace.capacity_active.toLocaleString("en")} sold</p>
            <div className="mt-2 h-2 rounded-pill bg-studio-bg" role="progressbar" aria-label="Sold" aria-valuemin={0} aria-valuemax={o.pace.capacity_active} aria-valuenow={o.pace.sold}>
              <div className="h-2 rounded-pill bg-terracotta" style={{ width: `${Math.min(100, (o.pace.sold / Math.max(1, o.pace.capacity_active)) * 100)}%` }} />
            </div>
            <p className="mt-3 text-sm">
              <span className={cn("mr-2 rounded-pill px-2 py-0.5 text-xs font-semibold", o.pace.state === "behind" ? "bg-warning text-on-primary" : o.pace.state === "ahead" ? "bg-success text-on-primary" : "bg-sand")}>
                {o.pace.state === "ahead" ? "Ahead" : o.pace.state === "behind" ? "Behind" : "On pace"}
              </span>
              {paceSentence(o.pace.state, o.pace.sold, o.pace.target_to_date)}
            </p>
            <p className="mt-2 text-xs text-text-secondary">Target pace is plain arithmetic: sales spread evenly over the sales window. It is not a forecast.</p>
          </section>
        ) : null}
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-2">
        <section aria-labelledby="recent-h" className="min-w-0 rounded-md border border-studio-border bg-studio-panel">
          <h2 id="recent-h" className="px-4 pt-4 text-base font-semibold">Recent orders</h2>
          {recent.length === 0 ? <p className="p-4 text-sm text-text-secondary">No orders yet.</p> : (
            <div tabIndex={0} role="region" aria-label="Recent orders, scrollable" className="focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-lapis overflow-x-auto">
              <table className="mt-2 w-full text-left text-sm">
                <thead className="text-xs text-text-secondary"><tr><th scope="col" className="px-4 py-2">Order</th><th scope="col" className="px-2 py-2">Buyer</th><th scope="col" className="px-2 py-2">Event</th><th scope="col" className="px-2 py-2 text-right">Total</th><th scope="col" className="px-4 py-2">Status</th></tr></thead>
                <tbody className="divide-y divide-studio-border">
                  {recent.map((r) => (
                    <tr key={r.id}>
                      <td className="tabular px-4 py-2">{r.short_id}</td>
                      <td className="px-2 py-2">{r.buyer}</td>
                      <td className="px-2 py-2"><span className="block max-w-48 truncate">{r.event}</span><span className="block text-xs text-text-secondary">{r.tiers}</span></td>
                      <td className="px-2 py-2 text-right"><Money cents={r.total_cents} /></td>
                      <td className="px-4 py-2"><StatusBadge status={r.status} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section aria-labelledby="events-h" className="min-w-0 rounded-md border border-studio-border bg-studio-panel p-4">
          <div className="flex items-center justify-between gap-2">
            <h2 id="events-h" className="text-base font-semibold">Your events</h2>
            <Link href={`/studio/events${orgQs}`} className="text-sm font-medium underline underline-offset-4">All events</Link>
          </div>
          {events.length === 0 ? (
            <p className="mt-3 text-sm text-text-secondary">{ctx.canWrite ? "No events yet. Create your first event to start selling." : "No events yet."}</p>
          ) : (
            <ul className="mt-3 divide-y divide-studio-border">
              {events.slice(0, 6).map((e) => (
                <li key={e.id} className="flex items-center justify-between gap-3 py-2">
                  <span className="min-w-0">
                    <Link href={`/studio/events/${e.id}${orgQs}`} className="block truncate font-medium hover:underline">{e.title}</Link>
                    <span className="text-xs text-text-secondary">{e.starts_at ? formatDay(e.starts_at, now) : "No date yet"} · {e.sold.toLocaleString("en")} of {e.active_total.toLocaleString("en")} sold</span>
                  </span>
                  <StatusBadge status={e.status} />
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </>
  );
}

export default function StudioOverviewPage(props: PageProps<"/studio">) {
  return (
    <>
      <h1 className="text-2xl">Overview</h1>
      <Suspense fallback={<div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-hidden>{[0, 1, 2, 3].map((i) => <div key={i} className="h-24 animate-pulse rounded-md bg-studio-border" />)}</div>}>
        <div className="mt-4"><OverviewBody searchParams={props.searchParams} /></div>
      </Suspense>
    </>
  );
}
