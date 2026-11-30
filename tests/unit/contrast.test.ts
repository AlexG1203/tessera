import { describe, expect, it } from "vitest";
import { PALETTES, coverFor, hashString } from "@/lib/domain/cover-fallback";

/** WCAG 2.x relative luminance and contrast ratio, computed rather than assumed (decision R-27). */
const lin = (c: number) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
export function luminance(hex: string) { const n = parseInt(hex.slice(1), 16); return 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255); }
export function contrast(a: string, b: string) { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x! + 0.05) / (y! + 0.05); }

describe("design tokens keep their contrast (R-27)", () => {
  const T = { ink: "#14110F", paper: "#F6F2EA", sand: "#E9E1D2", terracotta: "#C23B1F", lapis: "#2D3DB4", success: "#1F7A4D", warning: "#9A6200", danger: "#B42318", secondary: "#5B544C", white: "#FFFFFF", studioBg: "#F4F5F7" };

  it.each([
    ["white on terracotta (primary button)", T.white, T.terracotta],
    ["ink on paper (body text)", T.ink, T.paper],
    ["ink on sand", T.ink, T.sand],
    ["secondary text on paper", T.secondary, T.paper],
    ["secondary text on sand", T.secondary, T.sand],
    ["secondary text on the studio background", T.secondary, T.studioBg],
    ["lapis links on paper", T.lapis, T.paper],
    ["success text on paper", T.success, T.paper],
    ["warning text on white", T.warning, T.white],
    ["danger text on paper", T.danger, T.paper],
    ["danger text on white", T.danger, T.white],
    ["white on success / warning / danger pills", T.white, T.success],
    ["white on warning", T.white, T.warning],
    ["white on danger", T.white, T.danger],
  ])("%s passes AA (4.5:1)", (_n, fg, bg) => expect(contrast(fg, bg)).toBeGreaterThanOrEqual(4.5));

  it("the known FAILING pairs stay failing, so nobody starts using them for normal text", () => {
    expect(contrast(T.terracotta, T.sand)).toBeLessThan(4.5); // 4.10
    expect(contrast(T.warning, T.sand)).toBeLessThan(4.5);    // 3.92
  });

  it("non-text elements (focus ring, borders) meet 3:1", () => {
    expect(contrast(T.lapis, T.paper)).toBeGreaterThanOrEqual(3);
    expect(contrast(T.lapis, T.white)).toBeGreaterThanOrEqual(3);
  });
});

describe("cover fallback", () => {
  it("every palette's text on its own background passes AA", () => {
    for (const p of PALETTES) expect(contrast(p.ink, p.background), `${p.ink} on ${p.background}`).toBeGreaterThanOrEqual(4.5);
  });

  it("is deterministic: the same title (any case or spacing) always gives the same cover", () => {
    expect(coverFor("Nocturne: Warehouse 07")).toEqual(coverFor("  nocturne: warehouse 07 "));
    expect(coverFor("Nocturne: Warehouse 07").seed).toHaveLength(12);
  });

  it("different titles spread across the palettes, and the seed values are in [0,1)", () => {
    const titles = ["Nocturne", "Concrete Sunrise", "Halcyon Arena Night", "Lowlight", "Stage Left", "Mercury Hall", "Old Town Jazz", "Carpathian Sessions", "Founders Summit", "Midnight Run", "Hyperlink", "Folia", "Saltwave", "Tideline"];
    expect(new Set(titles.map((t) => coverFor(t).background)).size).toBeGreaterThanOrEqual(4);
    for (const t of titles) for (const s of coverFor(t).seed) { expect(s).toBeGreaterThanOrEqual(0); expect(s).toBeLessThan(1); }
  });

  it("the initial is the first letter or digit, upper-cased, with a safe default", () => {
    expect(coverFor("nocturne").initial).toBe("N");
    expect(coverFor("  Ștefan Cel Mare").initial).toBe("Ș");
    expect(coverFor("2 Days").initial).toBe("2");
    expect(coverFor("***").initial).toBe("T");
    expect(coverFor("").initial).toBe("T");
  });

  it("hashString is stable and well distributed", () => {
    expect(hashString("tessera")).toBe(hashString("tessera"));
    expect(hashString("a")).not.toBe(hashString("b"));
  });
});
