import { describe, expect, it } from "vitest";
import { chooseRef, cleanRef, cleanVisitorRef } from "../../src/lib/domain/referral";

describe("referral codes", () => {
  it("accepts short lowercase labels and folds case and spaces", () => {
    expect(cleanRef("newsletter")).toBe("newsletter");
    expect(cleanRef("  Spring_Promo-2 ")).toBe("spring_promo-2");
    expect(cleanRef("a")).toBe("a");
    expect(cleanRef("x".repeat(40))).toBe("x".repeat(40));
  });
  it("drops, never repairs, anything else", () => {
    for (const bad of ["", "   ", "x".repeat(41), "a b", "a/b", "a;b", "<script>", "a.b", "é", "a%20b", "../etc", "1; drop table orders", "\n", null, undefined, 5, {}, ["a"]]) {
      expect(cleanRef(bad as unknown), String(bad)).toBeNull();
    }
  });
  it("a visitor cannot pose as a source the platform writes itself", () => {
    for (const r of ["crew", "direct", "mock", "seed", "CREW", " Direct "]) expect(cleanVisitorRef(r), r).toBeNull();
    expect(cleanVisitorRef("crewmates")).toBe("crewmates");
  });
  it("a fresh ?ref= wins over a remembered one; a bad fresh one falls back to the remembered one", () => {
    expect(chooseRef("new", "old")).toBe("new");
    expect(chooseRef(null, "old")).toBe("old");
    expect(chooseRef("<bad>", "old")).toBe("old");
    expect(chooseRef("<bad>", "<worse>")).toBeNull();
    expect(chooseRef(undefined, undefined)).toBeNull();
  });
});
