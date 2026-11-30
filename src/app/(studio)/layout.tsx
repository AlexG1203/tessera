import { Suspense } from "react";
import { StudioShell } from "@/features/studio/components/StudioShell";
import { getEnv } from "@/lib/config/env";

/** Studio: the organizer's workspace. Desktop first, cooler neutral surfaces, same type. Auth and org are resolved per page. */
export default function StudioLayout({ children }: LayoutProps<"/">) {
  return (
    <div data-area="studio" className="flex min-h-dvh flex-1 flex-col bg-studio-bg">
      <Suspense fallback={<div className="h-14 border-b border-studio-border bg-studio-panel" aria-hidden />}>
        <StudioShell showAnalytics={getEnv().FEATURE_ANALYTICS}>{children}</StudioShell>
      </Suspense>
    </div>
  );
}
