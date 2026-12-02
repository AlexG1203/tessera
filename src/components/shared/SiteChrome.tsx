import Link from "next/link";
import { Suspense } from "react";
import { AccountNav, AccountNavFallback } from "@/components/shared/AccountNav";
import { DemoChip } from "@/components/shared/DemoChip";
import { Logo } from "@/components/shared/Logo";

/** Header, skip link, prototype banner and footer shared by every attendee-facing page (public and account). */
export function SiteChrome({ children }: { children: React.ReactNode }) {
  const isProduction = process.env.APP_ENV === "production";
  return (
    <>
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-sm focus:bg-ink focus:px-3 focus:py-2 focus:text-paper">
        Skip to content
      </a>
      {isProduction ? null : (
        <div className="border-b border-sand bg-raised px-4 py-1.5 text-center text-xs text-text-secondary">
          Prototype · fictional events and data · <DemoChip className="align-middle">Demo</DemoChip>
        </div>
      )}
      <header className="border-b border-sand bg-paper">
        <div className="mx-auto flex max-w-[1200px] items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <Link href="/" className="rounded-sm">
            <Logo />
          </Link>
          <nav aria-label="Primary" className="flex items-center gap-3 whitespace-nowrap text-sm font-medium sm:gap-4">
            <Link href="/explore" className="underline-offset-4 hover:underline">
              Explore
            </Link>
            <Link href="/ask" className="underline-offset-4 hover:underline">
              Ask
            </Link>
            <Link href="/account/tickets" className="underline-offset-4 hover:underline">
              My tickets
            </Link>
            <Suspense fallback={<AccountNavFallback />}>
              <AccountNav />
            </Suspense>
          </nav>
        </div>
      </header>
      <div id="main" className="flex flex-1 flex-col">
        {children}
      </div>
      <footer className="border-t border-sand px-4 py-6 text-center text-xs text-text-secondary">
        Tessera — a prototype by EPS · Fictional events and data
        {isProduction ? null : (
          <p className="mt-1">
            Demo status: payments {process.env.PAYMENT_PROVIDER === "stripe" ? "Stripe test mode" : "simulated (no card is charged)"} · Ask {process.env.ASK_MODE === "model" ? "with the language model" : "in rules mode"}
          </p>
        )}
      </footer>
    </>
  );
}
