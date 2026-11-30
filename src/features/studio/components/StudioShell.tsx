import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { DemoChip } from "@/components/shared/DemoChip";
import { Logo } from "@/components/shared/Logo";
import { getSessionUser } from "@/lib/auth/session";
import { listUserOrgs } from "@/lib/studio/context";
import { logoutAction } from "@/server/auth-actions";
import { StudioNav } from "./StudioNav";

/**
 * The frame around every Studio page: sidebar, organization switcher, role chip, sign out. It confirms the visitor is signed
 * in and belongs to at least one organization; WHICH organization a page shows is decided by that page from `?org=`.
 */
export async function StudioShell({ children, showAnalytics = false }: { children: React.ReactNode; showAnalytics?: boolean }) {
  const user = await getSessionUser();
  if (!user) redirect("/login?next=%2Fstudio");
  const orgs = await listUserOrgs(user.id);
  if (orgs.length === 0) notFound(); // not an organizer: there is no Studio for this account (the same answer as for a missing page)
  const isProduction = process.env.APP_ENV === "production";

  return (
    <>
      <a href="#studio-main" className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-sm focus:bg-ink focus:px-3 focus:py-2 focus:text-paper">
        Skip to content
      </a>
      <header className="flex h-14 items-center justify-between gap-4 border-b border-studio-border bg-studio-panel px-4">
        <div className="flex items-center gap-3">
          <Logo className="text-xl" />
          <span className="text-sm font-medium text-text-secondary">Studio</span>
          {isProduction ? null : <DemoChip>Fictional data</DemoChip>}
        </div>
        <form action={logoutAction}>
          <button type="submit" className="min-h-9 rounded-sm px-2 text-sm font-medium hover:underline">Sign out</button>
        </form>
      </header>
      <div className="flex flex-1 flex-col lg:flex-row">
        <Suspense fallback={<div className="h-14 border-b border-studio-border bg-studio-panel lg:h-auto lg:w-60 lg:border-b-0 lg:border-r" aria-hidden />}>
          <StudioNav orgs={orgs} showAnalytics={showAnalytics} />
        </Suspense>
        <main id="studio-main" className="min-w-0 flex-1 px-4 py-6 lg:px-8">{children}</main>
      </div>
    </>
  );
}
