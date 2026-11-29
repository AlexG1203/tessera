import { NextResponse, type NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/proxy-session";

/**
 * Proxy (Next 16's name for middleware). Responsibilities, and nothing more:
 *  1. refresh the Supabase session cookies;
 *  2. send signed-out users away from protected areas to /login?next=...
 * It never decides roles: membership/staff checks happen in layouts, route handlers and RLS.
 */
const PROTECTED = [/^\/account(\/|$)/, /^\/studio(\/|$)/, /^\/door(\/|$)/, /^\/events\/[^/]+\/checkout(\/|$)/];

export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const { response, user } = await updateSession(request);

  if (!user && PROTECTED.some((re) => re.test(pathname))) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    url.searchParams.set("next", pathname + search);
    return NextResponse.redirect(url);
  }
  return response();
}

export const config = {
  // Skip static assets, images, and machine-to-machine endpoints that authenticate themselves.
  matcher: ["/((?!_next/static|_next/image|favicon.ico|api/webhooks|api/internal|.*\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)"],
};
