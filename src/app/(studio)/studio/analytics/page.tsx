import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { Money } from "@/components/shared/Money";
import { getEnv } from "@/lib/config/env";
import { stepRate } from "@/lib/domain/funnel";
import { getAnalytics } from "@/lib/studio/analytics";
import { getStudioContext } from "@/lib/studio/context";
import { listOrgEvents } from "@/lib/studio/queries";

export const metadata: Metadata = { title: "Studio analytics", robots: { index: false } };

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-lapis";

async function Body({ searchParams }: PageProps<"/studio/analytics">) {
  await connection();
  if (!getEnv().FEATURE_ANALYTICS) notFound();
  const sp = await searchParams;
  const ctx = await getStudioContext(typeof sp.org === "string" ? sp.org : undefined, "/studio/analytics");
  const events = await listOrgEvents(ctx.org.id);
  // an id from another organization is simply ignored
  const eventId = typeof sp.event === "string" && events.some((e) => e.id === sp.event) ? sp.event : undefined;
  const a = await getAnalytics(ctx.userId, ctx.org.id, eventId);
  const steps = [
    { label: "Checkouts started", n: a.funnel.holds, rate: null as number | null },
    { label: "Orders created", n: a.funnel.orders, rate: stepRate(a.funnel.orders, a.funnel.holds) },
    { label: "Orders paid", n: a.funnel.paid, rate: stepRate(a.funnel.paid, a.funnel.orders) },
  ];
  const widest = Math.max(1, ...steps.map((s) => s.n));

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="text-2xl">Analytics</h1>
        <form method="get" className="flex items-end gap-2">
          <input type="hidden" name="org" value={ctx.org.id} />
          <div className="flex flex-col gap-1">
            <label htmlFor="an-event" className="text-sm font-medium">Event</label>
            <select id="an-event" name="event" defaultValue={eventId ?? ""} className="min-h-10 rounded-sm border border-studio-border bg-surface px-2 text-sm">
              <option value="">All events</option>
              {events.map((e) => <option key={e.id} value={e.id}>{e.title}</option>)}
            </select>
          </div>
          <button type="submit" className="min-h-10 rounded-sm border border-control px-3 text-sm font-medium hover:bg-sand">Show</button>
        </form>
      </div>

      <section aria-labelledby="funnel-h" className="mt-6 rounded-md border border-studio-border bg-studio-panel p-4">
        <h2 id="funnel-h" className="text-base font-semibold">Checkout funnel</h2>
        <p className="mt-1 text-xs text-text-secondary">From the moment a buyer holds tickets. Page views are not tracked in this prototype, so there is no visitor step. Crew Plans are left out: a plan is one shared hold for several buyers.</p>
        <ol className="mt-4 space-y-3">
          {steps.map((s) => (
            <li key={s.label}>
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span className="font-medium">{s.label}</span>
                <span className="tabular">{s.n.toLocaleString("en")}{s.rate !== null ? <span className="ml-2 text-text-secondary">{s.rate}% of the step before</span> : null}</span>
              </div>
              <div className="mt-1 h-2 rounded-pill bg-studio-bg" aria-hidden><div className="h-2 rounded-pill bg-terracotta" style={{ width: `${(s.n / widest) * 100}%` }} /></div>
            </li>
          ))}
        </ol>
      </section>

      <div className="mt-4 grid gap-4 xl:grid-cols-2">
        <section aria-labelledby="tiers-h" className="min-w-0 rounded-md border border-studio-border bg-studio-panel">
          <h2 id="tiers-h" className="px-4 pt-4 text-base font-semibold">Revenue by ticket type</h2>
          {a.tiers.length === 0 ? <p className="p-4 text-sm text-text-secondary">No paid orders yet.</p> : (
            <div tabIndex={0} role="region" aria-label="Revenue by ticket type, scrollable" className={`${FOCUS} overflow-x-auto`}>
              <table className="mt-2 w-full text-left text-sm">
                <thead className="text-xs text-text-secondary"><tr><th scope="col" className="px-4 py-2">Event</th><th scope="col" className="px-2 py-2">Type</th><th scope="col" className="px-2 py-2 text-right">Tickets</th><th scope="col" className="px-4 py-2 text-right">Revenue</th></tr></thead>
                <tbody className="divide-y divide-studio-border">
                  {a.tiers.map((t) => <tr key={`${t.event}|${t.tier}`}><td className="px-4 py-2">{t.event}</td><td className="px-2 py-2">{t.tier}</td><td className="tabular px-2 py-2 text-right">{t.tickets}</td><td className="px-4 py-2 text-right"><Money cents={t.revenue_cents} /></td></tr>)}
                </tbody>
              </table>
            </div>
          )}
        </section>
        <section aria-labelledby="chan-h" className="min-w-0 rounded-md border border-studio-border bg-studio-panel">
          <h2 id="chan-h" className="px-4 pt-4 text-base font-semibold">Where orders came from</h2>
          {a.channels.length === 0 ? <p className="p-4 text-sm text-text-secondary">No paid orders yet.</p> : (
            <div tabIndex={0} role="region" aria-label="Channels, scrollable" className={`${FOCUS} overflow-x-auto`}>
              <table className="mt-2 w-full text-left text-sm">
                <thead className="text-xs text-text-secondary"><tr><th scope="col" className="px-4 py-2">Channel</th><th scope="col" className="px-2 py-2 text-right">Orders</th><th scope="col" className="px-4 py-2 text-right">Revenue</th></tr></thead>
                <tbody className="divide-y divide-studio-border">
                  {a.channels.map((c) => <tr key={c.source}><td className="px-4 py-2 font-medium">{c.source}</td><td className="tabular px-2 py-2 text-right">{c.orders}</td><td className="px-4 py-2 text-right"><Money cents={c.revenue_cents} /></td></tr>)}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </>
  );
}

export default function AnalyticsPage(props: PageProps<"/studio/analytics">) {
  return (
    <Suspense fallback={<div className="h-40 animate-pulse rounded-md bg-studio-border" aria-hidden />}>
      <Body {...props} />
    </Suspense>
  );
}
