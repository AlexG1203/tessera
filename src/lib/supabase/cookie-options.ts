/**
 * Session cookie hardening (blueprint section 10: "sessions are httpOnly cookies").
 * @supabase/ssr defaults to httpOnly: false because ITS browser client reads the cookie. Tessera never reads the session
 * in browser code (the browser client is used only for the re-authentication dialog and signed uploads), so the cookie
 * is made unreadable from JavaScript: an injected script can no longer steal a session.
 * `secure` follows the site URL, so local http development still works.
 */
export interface CookieOpts {
  path?: string;
  sameSite?: boolean | "lax" | "strict" | "none";
  httpOnly?: boolean;
  secure?: boolean;
  maxAge?: number;
  domain?: string;
  expires?: Date;
}

export function hardenCookie(options: CookieOpts | undefined, siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? ""): CookieOpts {
  return {
    ...(options ?? {}),
    httpOnly: true,
    sameSite: "lax",
    secure: siteUrl.startsWith("https://"),
    path: options?.path ?? "/",
  };
}
