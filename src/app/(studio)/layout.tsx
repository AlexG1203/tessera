import { connection } from "next/server";
import { Suspense } from "react";
import { StudioShell } from "@/features/studio/components/StudioShell";
import { getEnv } from "@/lib/config/env";

/**
 * The shell reads a feature flag, which is configuration, so it can only be known for a real request: reading it while the app is being BUILT
 * would demand every secret at build time (the environment is parsed lazily precisely so `next build` runs without them). The wait happens inside
 * the Suspense boundary, so the page around it still prerenders as a static shell.
 */
async function Shell({ children }: { children: React.ReactNode }) {
  await connection();
  return <StudioShell showAnalytics={getEnv().FEATURE_ANALYTICS}>{children}</StudioShell>;
}

/** Studio: the organizer's workspace. Desktop first, cooler neutral surfaces, same type. Auth and org are resolved per page. */
export default function StudioLayout({ children }: LayoutProps<"/">) {
  return (
    <div data-area="studio" className="flex min-h-dvh flex-1 flex-col bg-studio-bg">
      <Suspense fallback={<div className="h-14 border-b border-studio-border bg-studio-panel" aria-hidden />}>
        <Shell>{children}</Shell>
      </Suspense>
    </div>
  );
}
