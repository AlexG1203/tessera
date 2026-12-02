import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { Money } from "@/components/shared/Money";
import { StatusBadge } from "@/components/shared/StatusBadge";
import { AttendeesTable } from "@/features/studio/components/AttendeesTable";
import { DuplicateButton } from "@/features/studio/components/DuplicateButton";
import { EventWizard } from "@/features/studio/components/EventWizard";
import { PromoPanel, type PromoRow } from "@/features/studio/components/PromoPanel";
import { TierToggle } from "@/features/studio/components/TierToggle";
import { formatEventWhen } from "@/lib/domain/dates";
import { getEnv } from "@/lib/config/env";
import { getStudioContext, requireEventAccess } from "@/lib/studio/context";
import { getChannelSplit } from "@/lib/studio/channels";
import { loadEditor } from "@/lib/studio/event-editor";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { CancelSection } from "./CancelSection";
import { uuidParam } from "@/lib/schemas/holds";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Event", robots: { index: false } };
const BASE_TABS: ReadonlyArray<readonly [string, string]> = [["overview", "Overview"], ["tickets", "Tickets"], ["attendees", "Attendees"], ["settings", "Settings"]];
// "Promo codes" exists only while FEATURE_PROMO is on (should-have S1)
const withPromo = (tabs: ReadonlyArray<readonly [string, string]>) => [...tabs.slice(0, 3), ["promo", "Promo codes"] as const, ...tabs.slice(3)];

async function Body({ params, searchParams }: PageProps<"/studio/events/[id]">) {
  await connection();
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const parsed = uuidParam.safeParse(id);
  if (!parsed.success) notFound();
  const here = `/studio/events/${id}`;
  // The organization is the EVENT's organization, and membership in it is what grants access: a foreign event is a 404.
  const probe = await getStudioContext(undefined, here);
  const access = await requireEventAccess(probe.userId, parsed.data);
  const ctx = await getStudioContext(access.orgId, here);
  const event = await loadEditor(parsed.data);
  if (!event) notFound();
  const orgQs = `?org=${ctx.org.id}`;

  // A draft is edited in the wizard; a published event has tabs.
  if (event.status === "draft") return <EventWizard event={event} canWrite={ctx.canWrite} orgQs={orgQs} initialStep={Number(sp.step) || 1} />;

  const TABS = getEnv().FEATURE_PROMO ? withPromo(BASE_TABS) : BASE_TABS;
  const tab = TABS.some(([k]) => k === sp.tab) ? (sp.tab as string) : "overview";
  const channels = tab === "overview" && getEnv().FEATURE_REFERRAL ? await getChannelSplit(ctx.userId, event.id) : null;
  const promoCodes: PromoRow[] = tab === "promo"
    ? (((await createAdminSupabase().from("promo_codes").select("id, code, kind, value, max_uses, used_count, valid_from, valid_to, is_active").eq("event_id", event.id).order("created_at")).data ?? []) as PromoRow[])
    : [];
  const sold = event.tiers.reduce((n, t) => n + t.quantity_sold, 0);
  const active = event.tiers.filter((t) => t.is_active).reduce((n, t) => n + t.quantity_total, 0);
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="mb-1"><StatusBadge status={event.status} /></p>
          <h1 className="text-2xl">{event.title}</h1>
          {event.starts_at && event.ends_at ? <p className="text-sm text-text-secondary">{formatEventWhen(event.starts_at, event.ends_at)}</p> : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {getEnv().FEATURE_DUPLICATE && ctx.canWrite ? <DuplicateButton eventId={event.id} orgId={ctx.org.id} /> : null}
          <Link href={`/events/${event.slug}`} className="min-h-10 content-center rounded-sm border border-control px-3 text-sm font-medium hover:bg-sand">View event</Link>
        </div>
      </div>
      <nav aria-label="Event sections" className="mt-4 flex gap-1 overflow-x-auto border-b border-studio-border [&>a]:shrink-0">
        {TABS.map(([k, label]) => (
          <Link key={k} href={`/studio/events/${event.id}?org=${ctx.org.id}&tab=${k}`} aria-current={tab === k ? "page" : undefined}
            className={cn("-mb-px min-h-10 content-center border-b-2 px-3 text-sm font-medium", tab === k ? "border-control" : "border-transparent text-text-secondary hover:text-ink")}>{label}</Link>
        ))}
      </nav>
      <div className="mt-4">
        {tab === "overview" ? (
          <dl className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-md border border-studio-border bg-studio-panel p-4"><dt className="text-sm text-text-secondary">Sold</dt><dd className="tabular text-2xl font-semibold">{sold.toLocaleString("en")} of {active.toLocaleString("en")}</dd></div>
            <div className="rounded-md border border-studio-border bg-studio-panel p-4"><dt className="text-sm text-text-secondary">Capacity</dt><dd className="tabular text-2xl font-semibold">{event.capacity?.toLocaleString("en") ?? "Not set"}</dd></div>
            <div className="rounded-md border border-studio-border bg-studio-panel p-4"><dt className="text-sm text-text-secondary">Public page</dt><dd className="mt-1"><Link className="font-medium underline underline-offset-4" href={`/events/${event.slug}`}>/events/{event.slug}</Link></dd></div>
          </dl>
        ) : null}
        {tab === "overview" && channels ? (
          <section aria-labelledby="channels-h" className="mt-6">
            <h2 id="channels-h" className="text-lg font-semibold">Where orders came from</h2>
            {channels.length === 0 ? <p className="mt-2 text-sm text-text-secondary">No paid orders yet.</p> : (
              <div tabIndex={0} role="region" aria-label="Channels, scrollable" className="focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-lapis mt-2 overflow-x-auto rounded-md border border-studio-border bg-studio-panel">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-studio-border text-xs text-text-secondary"><tr><th scope="col" className="px-3 py-2">Channel</th><th scope="col" className="px-3 py-2">Orders</th><th scope="col" className="px-3 py-2">Revenue</th></tr></thead>
                  <tbody className="divide-y divide-studio-border">
                    {channels.map((c) => <tr key={c.source}><td className="px-3 py-2 font-medium">{c.source}</td><td className="tabular px-3 py-2">{c.orders}</td><td className="px-3 py-2"><Money cents={c.revenue_cents} /></td></tr>)}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        ) : null}
        {tab === "tickets" ? (
          <div tabIndex={0} role="region" aria-label="Ticket types, scrollable" className="focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-lapis overflow-x-auto rounded-md border border-studio-border bg-studio-panel">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-studio-border text-xs text-text-secondary"><tr>{["Type", "Price", "Quantity", "Sold", "Held", "Available", "On sale"].map((h) => <th key={h} scope="col" className="px-3 py-2">{h}</th>)}</tr></thead>
              <tbody className="divide-y divide-studio-border">
                {event.tiers.map((t) => (
                  <tr key={t.id}>
                    <td className="px-3 py-2 font-medium">{t.name}</td>
                    <td className="px-3 py-2"><Money cents={t.price_cents} /></td>
                    <td className="tabular px-3 py-2">{t.quantity_total}</td>
                    <td className="tabular px-3 py-2">{t.quantity_sold}</td>
                    <td className="tabular px-3 py-2">{t.held}</td>
                    <td className="tabular px-3 py-2">{Math.max(0, t.quantity_total - t.quantity_sold - t.held)}</td>
                    <td className="px-3 py-2"><TierToggle eventId={event.id} tierId={t.id} name={t.name} active={t.is_active} canWrite={ctx.canWrite} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
        {tab === "promo" ? <PromoPanel eventId={event.id} codes={promoCodes} canWrite={ctx.canWrite} /> : null}
        {tab === "attendees" ? <AttendeesTable eventId={event.id} canExport={ctx.canExport} /> : null}
        {tab === "settings" ? (
          <div className="space-y-4">
          <div className="max-w-xl rounded-md border border-studio-border bg-studio-panel p-4 text-sm">
            {event.status === "cancelled" ? <p>This event was cancelled. It is no longer on sale and its tickets no longer work.</p> : (
              <>
                <p>This event is live. Its web address, venue and the price of any ticket that has been ordered are locked.</p>
                <p className="mt-2 text-text-secondary">Editing a published event is not part of this prototype. To change details before sales, edit the event while it is a draft.</p>
              </>
            )}
          </div>
          {getEnv().FEATURE_CANCEL_EVENT ? <CancelSection userId={ctx.userId} eventId={event.id} title={event.title} status={event.status} canWrite={ctx.canWrite} /> : null}
          </div>
        ) : null}
      </div>
    </>
  );
}

export default function EventManagerPage(props: PageProps<"/studio/events/[id]">) {
  return (
    <Suspense fallback={<div className="h-40 animate-pulse rounded-md bg-studio-border" aria-hidden />}>
      <Body {...props} />
    </Suspense>
  );
}
