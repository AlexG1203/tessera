/**
 * Open-redirect guard for `next` parameters: only same-origin relative paths are accepted.
 * Rejects absolute URLs, protocol-relative URLs ("//evil.com"), backslash tricks and control characters.
 */
export function safeNext(next: string | null | undefined): string | null {
  if (!next) return null;
  if (next.length > 300) return null;
  if (!next.startsWith("/")) return null;
  if (next.startsWith("//")) return null;
  if (next.includes("\\")) return null;
  if (/[\u0000-\u001f\u007f]/.test(next)) return null;
  try {
    const u = new URL(next, "http://tessera.invalid");
    if (u.origin !== "http://tessera.invalid") return null;
  } catch {
    return null;
  }
  return next;
}
