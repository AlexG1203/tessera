import { NextResponse, type NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/proxy-session";

/**
 * Proxy (Next 16's name for middleware). Responsibilities, and nothing more:
 *  1. refresh the Supabase session cookies;
 *  2. send signed-out users away from protected areas to /login?next=...
 * It never decides roles: membership/staff checks happen in layouts, route handlers and RLS.
 */
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const PROTECTED =[/^\/account(\/|$)/, /^\/studio(\/|$)/, /^\/door(\/|$)/, /^\/events\/[^/]+\/checkout(\/|$)/];

export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const { response, user } = await updateSession(request);

  // A slug that cannot be a slug never reaches the page. With Cache Components a request-time notFound() runs after the
  // response has started (status stays 200), so the cheap, database-free half of the check lives here and returns a real 404.
  // A well-formed slug that matches no event still renders the not-found page with `noindex` (documented limit).
  const eventPath = /^\/(?:events|o)\/([^/]+)(\/|$)/.exec(pathname);
  if (eventPath) {
    let slug = eventPath[1]!;
    try { slug = decodeURIComponent(slug); } catch { slug = ""; }
    if (!SLUG.test(slug) || slug.length > 120) {
      const url = request.nextUrl.clone();
      url.pathname = "/_unknown-page";
      url.search = "";
      const rewritten = NextResponse.rewrite(url);
      for (const c of response().cookies.getAll()) rewritten.cookies.set(c); // keep a refreshed session
      return rewritten;
    }
  }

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
