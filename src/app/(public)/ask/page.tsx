import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { AskResults } from "@/features/ask/components/AskResults";
import { AskBar } from "@/features/discovery/components/AskBar";
import { askTessera } from "@/lib/ask";
import { ASK_EXAMPLES } from "@/lib/ask/examples";

export const metadata: Metadata = { title: "Ask Tessera", description: "Describe the night you want and we will find it in the catalog." };

async function AskBody({ searchParams }: { searchParams: PageProps<"/ask">["searchParams"] }) {
  await connection();
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.trim() : "";
  if (!q) {
    return (
      <div className="mt-8">
        <p className="text-text-secondary">Try one of these:</p>
        <ul className="mt-3 flex flex-col gap-2" aria-label="Example questions">
          {ASK_EXAMPLES.map((ex) => (
            <li key={ex}>
              <a href={`/ask?q=${encodeURIComponent(ex)}`} className="inline-flex min-h-11 items-center rounded-sm border border-sand bg-surface px-3 text-sm hover:bg-sand">{ex}</a>
            </li>
          ))}
        </ul>
      </div>
    );
  }
  const now = new Date();
  const result = await askTessera(q, { now, log: (line) => console.log(JSON.stringify({ level: "info", ...line })) });
  return (
    <div className="mt-8">
      <AskResults initial={{ ...result, server_now: now.toISOString() }} />
    </div>
  );
}

function Skeleton() {
  return (
    <div className="mt-8" aria-hidden>
      <div className="h-11 w-2/3 animate-pulse rounded-sm bg-sand" />
      <div className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
        {[0, 1, 2].map((i) => <div key={i} className="h-64 animate-pulse rounded-md bg-sand" />)}
      </div>
    </div>
  );
}

export default function AskPage(props: PageProps<"/ask">) {
  return (
    <main className="mx-auto w-full max-w-[1200px] flex-1 px-4 py-10 sm:px-6">
      <h1 className="text-4xl">Ask Tessera</h1>
      <p className="mt-2 max-w-xl text-text-secondary">Say what you want in your own words. We show what we understood, and every result is a real event from our catalog.</p>
      <Suspense fallback={null}>
        <AskPageBar searchParams={props.searchParams} />
      </Suspense>
      <Suspense fallback={<Skeleton />}>
        <AskBody searchParams={props.searchParams} />
      </Suspense>
    </main>
  );
}

/** The search box keeps the sentence the visitor typed. It reads the URL, so it sits in its own Suspense boundary. */
async function AskPageBar({ searchParams }: { searchParams: PageProps<"/ask">["searchParams"] }) {
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.slice(0, 200) : "";
  return (
    <div className="mt-6 max-w-2xl">
      <AskBar key={q} size="compact" defaultValue={q} />
    </div>
  );
}
