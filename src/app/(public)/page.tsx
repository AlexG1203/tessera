import { connection } from "next/server";
import { Suspense } from "react";
import { HomeFeed, HomeSkeleton } from "@/features/discovery/components/HomeFeed";
import { AskBar } from "@/features/discovery/components/AskBar";

async function Feed() {
  await connection(); // "this weekend" and availability are facts about right now
  return <HomeFeed now={new Date()} />;
}

export default function Home() {
  return (
    <main className="mx-auto w-full max-w-[1200px] flex-1 px-4 py-10 sm:px-6">
      <header className="max-w-2xl">
        <h1 className="text-4xl sm:text-5xl">Find the night. Bring your crew.</h1>
        <p className="mt-3 text-lg text-text-secondary">Describe what you are after in a sentence. Prices always include fees.</p>
      </header>
      <div className="mt-6 max-w-2xl"><AskBar size="full" /></div>
      <Suspense fallback={<HomeSkeleton />}>
        <Feed />
      </Suspense>
    </main>
  );
}
