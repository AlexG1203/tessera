import Link from "next/link";
import { getSessionUser } from "@/lib/auth/session";
import { logoutAction } from "@/server/auth-actions";

/**
 * The only part of the header that depends on who is signed in. It reads cookies, so it is rendered inside <Suspense>:
 * the rest of the page prerenders as a static shell and this streams in (Next 16 Cache Components).
 */
export async function AccountNav() {
  const user = await getSessionUser();
  return user ? (
    <form action={logoutAction}>
      <button type="submit" className="min-h-11 whitespace-nowrap hover:underline underline-offset-4">
        Sign out
      </button>
    </form>
  ) : (
    <Link href="/login" className="min-h-11 content-center whitespace-nowrap hover:underline underline-offset-4">
      Sign in
    </Link>
  );
}

/** Same footprint as the real control, so nothing shifts when it streams in. */
export function AccountNavFallback() {
  return <span aria-hidden className="inline-block h-11 w-16 animate-pulse rounded-sm bg-sand" />;
}
