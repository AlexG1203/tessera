import Link from "next/link";

/** Shown for any page that does not exist (a real 404 when the proxy catches it, a noindex 404 page when it streams). */
export default function NotFound() {
  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col justify-center px-4 py-24">
      <p className="text-sm font-medium text-text-secondary">404</p>
      <h1 className="mt-2 text-4xl">We could not find that page.</h1>
      <p className="mt-3 text-text-secondary">The event may have been removed, or the link may be mistyped.</p>
      <div className="mt-8 flex flex-wrap gap-3">
        <Link href="/explore" className="inline-flex min-h-11 items-center rounded-sm bg-terracotta px-4 font-medium text-on-primary hover:brightness-95">
          Explore events
        </Link>
        <Link href="/" className="inline-flex min-h-11 items-center rounded-sm border border-control px-4 font-medium hover:bg-sand">
          Back to home
        </Link>
      </div>
    </main>
  );
}
