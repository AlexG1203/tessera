"use client";

import Link from "next/link";
import { useEffect } from "react";

/**
 * The last safety net: an unexpected failure while rendering a page. It says what happened in plain words, offers a retry and a
 * way out, and shows only the digest (a reference an operator can search for), never the error text or a stack.
 */
export default function ErrorPage({ error, unstable_retry }: { error: Error & { digest?: string }; unstable_retry: () => void }) {
  useEffect(() => { console.error("page error", error.digest ?? "(no digest)"); }, [error]);
  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col justify-center px-4 py-24">
      <p className="text-sm font-medium text-text-secondary">Something went wrong</p>
      <h1 className="mt-2 text-4xl">We could not load this page.</h1>
      <p className="mt-3 text-text-secondary">It is us, not you. Nothing you did was lost: a payment or a hold in progress is safe and will settle on its own.</p>
      {error.digest ? <p className="mt-2 text-xs text-text-secondary">Reference: <span className="tabular">{error.digest}</span></p> : null}
      <div className="mt-8 flex flex-wrap gap-3">
        <button type="button" onClick={() => unstable_retry()} className="inline-flex min-h-11 items-center rounded-sm bg-terracotta px-4 font-medium text-on-primary hover:brightness-95">
          Try again
        </button>
        <Link href="/" className="inline-flex min-h-11 items-center rounded-sm border border-control px-4 font-medium hover:bg-sand">
          Back to home
        </Link>
      </div>
    </main>
  );
}
