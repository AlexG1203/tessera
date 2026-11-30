"use client";

import { useEffect } from "react";
import { cleanVisitorRef, REF_COOKIE, REF_MAX_AGE_SECONDS } from "@/lib/domain/referral";

/**
 * Remembers where a visitor came from (?ref=...), for the referral channel report (should-have S4, behind FEATURE_REFERRAL).
 * Renders nothing. A valid code is kept in sessionStorage and a 30 day first-party cookie; an invalid one is ignored, and a
 * previously remembered code is left alone. It only ever labels an order; it never changes a price.
 */
export function RefCapture() {
  useEffect(() => {
    const ref = cleanVisitorRef(new URLSearchParams(window.location.search).get("ref"));
    if (!ref) return;
    try { window.sessionStorage.setItem(REF_COOKIE, ref); } catch { /* storage blocked: the cookie still works */ }
    document.cookie = `${REF_COOKIE}=${ref}; max-age=${REF_MAX_AGE_SECONDS}; path=/; samesite=lax`;
  }, []);
  return null;
}

/** The code to send with an order, from this tab's storage or the cookie. Null when there is none. */
export function rememberedRef(): string | null {
  let fromStorage: string | null = null;
  try { fromStorage = window.sessionStorage.getItem(REF_COOKIE); } catch { /* ignore */ }
  const fromCookie = document.cookie.split("; ").find((c) => c.startsWith(`${REF_COOKIE}=`))?.slice(REF_COOKIE.length + 1) ?? null;
  return cleanVisitorRef(fromStorage) ?? cleanVisitorRef(fromCookie);
}
