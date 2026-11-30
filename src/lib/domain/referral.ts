/**
 * Referral codes (should-have S4). A code is a short label that says where a buyer came from: ?ref=newsletter. It is written onto
 * the order as `source` and only ever used to count, never to price anything. So the rule is strict and boring: lowercase letters,
 * digits, dash and underscore, at most 40 characters. Anything else is dropped, not repaired.
 */
export const REF_PATTERN = /^[a-z0-9_-]{1,40}$/;
export const REF_COOKIE = "tsr_ref";
export const REF_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;

/** The cleaned code, or null if the value is not a valid referral code. Case is folded: "Newsletter" and "newsletter" are one channel. */
export function cleanRef(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const v = value.trim().toLowerCase();
  return REF_PATTERN.test(v) ? v : null;
}

/** Sources the platform itself writes, so a visitor cannot pose as them with ?ref=. */
export const RESERVED_SOURCES = new Set(["crew", "direct", "mock", "seed"]);

/** A code a visitor may bring: valid, and not one of our own labels. */
export function cleanVisitorRef(value: unknown): string | null {
  const v = cleanRef(value);
  return v && !RESERVED_SOURCES.has(v) ? v : null;
}

/** The code to send with an order: a fresh ?ref= wins over the one remembered earlier. */
export function chooseRef(fromUrl: unknown, remembered: unknown): string | null {
  return cleanVisitorRef(fromUrl) ?? cleanVisitorRef(remembered);
}
