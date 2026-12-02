import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { FilterPanel } from "@/features/discovery/components/FilterPanel";
import { ResultsGrid, ResultsSkeleton } from "@/features/discovery/components/ResultsGrid";
import { getEnv } from "@/lib/config/env";
import { listFacets } from "@/lib/db/events";

export const metadata: Metadata = { title: "Explore events", description: "Browse festivals, concerts, club nights, conferences, sports and culture." };

/** Everything that reads the request (filters in the URL) or the live catalog streams in here, behind a skeleton. */
async function ExploreBody({ searchParams }: { searchParams: PageProps<"/explore">["searchParams"] }) {
  await connection(); // availability and "this weekend" depend on the moment of the request, never a stale snapshot
  const now = new Date();
  const [sp, facets] = await Promise.all([searchParams, listFacets()]);
  return (
    <div className="mt-8 grid gap-10 lg:grid-cols-[18rem_1fr]">
      <aside aria-label="Filters" className="lg:sticky lg:top-6 lg:self-start">
        <details className="rounded-md border border-sand bg-surface p-4 lg:hidden" >
          <summary className="min-h-11 cursor-pointer content-center font-medium">Filters</summary>
          <div className="mt-4"><Suspense fallback={null}><FilterPanel facets={facets} nowIso={now.toISOString()} /></Suspense></div>
        </details>
        <div className="hidden lg:block"><Suspense fallback={null}><FilterPanel facets={facets} nowIso={now.toISOString()} /></Suspense></div>
      </aside>
      <Suspense fallback={<ResultsSkeleton />}>
        <ResultsGrid searchParams={sp} now={now} mapEnabled={getEnv().FEATURE_MAP} />
      </Suspense>
    </div>
  );
}

export default function ExplorePage(props: PageProps<"/explore">) {
  return (
    <main className="mx-auto w-full max-w-[1200px] flex-1 px-4 py-10 sm:px-6">
      <h1 className="text-4xl">Explore</h1>
      <p className="mt-2 max-w-xl text-text-secondary">Everything on sale, with the full price shown up front. Fees are included in every number you see.</p>
      <Suspense fallback={<ResultsSkeleton />}>
        <ExploreBody searchParams={props.searchParams} />
      </Suspense>
    </main>
  );
}
