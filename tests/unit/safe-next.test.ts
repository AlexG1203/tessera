import { describe, expect, it } from "vitest";
import { safeNext } from "@/lib/auth/safe-next";

describe("AUTH-4 — open redirect guard", () => {
  it.each([
    ["/", "/"],
    ["/studio", "/studio"],
    ["/events/nocturne-warehouse-07?tier=abc&qty=2", "/events/nocturne-warehouse-07?tier=abc&qty=2"],
    ["/plans/123?claim=1", "/plans/123?claim=1"],
  ])("accepts %s", (input, out) => expect(safeNext(input)).toBe(out));

  it.each([
    "//evil.com",
    "https://evil.com",
    "http://evil.com/x",
    "/\\evil.com",
    "\\evil.com",
    "evil.com",
    "javascript:alert(1)",
    "/foo\nSet-Cookie: x=1",
    "/foo\u0000bar",
    "",
    null,
    undefined,
    "/" + "a".repeat(400),
    "///evil.com",
    "/%2F%2Fevil.com/../..//evil.com",
  ])("rejects %j", (input) => {
    const r = safeNext(input as string | null | undefined);
    // The only allowed outcomes for hostile input are null or a same-origin relative path.
    if (r !== null) {
      expect(r.startsWith("/")).toBe(true);
      expect(r.startsWith("//")).toBe(false);
      expect(new URL(r, "http://tessera.invalid").origin).toBe("http://tessera.invalid");
    }
  });

  it("rejects the classic bypasses outright", () => {
    for (const bad of ["//evil.com", "https://evil.com", "/\\evil.com", "javascript:alert(1)", "evil.com"]) {
      expect(safeNext(bad)).toBeNull();
    }
  });
});
