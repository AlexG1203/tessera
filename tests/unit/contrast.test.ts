import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PALETTES, coverFor, hashString } from "@/lib/domain/cover-fallback";

/** WCAG 2.x relative luminance and contrast ratio, computed rather than assumed (decision R-27). */
const lin = (c: number) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
export function luminance(hex: string) { const n = parseInt(hex.slice(1), 16); return 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255); }
export function contrast(a: string, b: string) { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x! + 0.05) / (y! + 0.05); }

/** The tokens as the stylesheet declares them: the test READS globals.css, so the numbers below cannot drift from what is shipped. */
const css = readFileSync(join(process.cwd(), "src/app/globals.css"), "utf8");
const token = (name: string) => {
  // [ \t]* rather than a backslash class: this line is the one place an escape could be silently dropped
  const m = new RegExp("--color-" + name + ":[ \t]*(#[0-9a-fA-F]{6})").exec(css);
  if (!m) throw new Error(`token --color-${name} not found in globals.css`);
  return m[1]!.toUpperCase();
};

describe("the night theme keeps its contrast (R-27)", () => {
  const T = {
    page: token("paper"), surface: token("surface"), raised: token("raised"), quiet: token("sand"), control: token("control"),
    text: token("text"), muted: token("text-secondary"), faint: token("text-disabled"), onAccent: token("on-primary"),
    pink: token("terracotta"), cyan: token("lapis"), green: token("success"), amber: token("warning"), red: token("danger"),
    studioBg: token("studio-bg"), studioPanel: token("studio-panel"), studioBorder: token("studio-border"), white: "#FFFFFF",
  };

  it.each([
    ["body text on the page", T.text, T.page],
    ["body text on a card", T.text, T.surface],
    ["body text on a raised surface", T.text, T.raised],
    ["secondary text on the page", T.muted, T.page],
    ["secondary text on a card", T.muted, T.surface],
    ["secondary text on a raised surface", T.muted, T.raised],
    ["secondary text on the studio background", T.muted, T.studioBg],
    ["secondary text on a studio panel", T.muted, T.studioPanel],
    ["body text on a studio panel", T.text, T.studioPanel],
    ["DARK text on the pink primary button", T.onAccent, T.pink],
    ["pink text on the page", T.pink, T.page],
    ["pink text on a card", T.pink, T.surface],
    ["cyan links on the page", T.cyan, T.page],
    ["cyan links on a card", T.cyan, T.surface],
    ["success text on the page", T.green, T.page],
    ["warning text on a card", T.amber, T.surface],
    ["danger text on the page", T.red, T.page],
    ["danger text on a card", T.red, T.surface],
    ["danger text on a studio panel", T.red, T.studioPanel],
    ["dark text on a success pill", T.onAccent, T.green],
    ["dark text on a warning pill", T.onAccent, T.amber],
    ["dark text on a danger pill", T.onAccent, T.red],
    ["dark text on the cyan fill", T.onAccent, T.cyan],
    ["page text on a selected (light) chip", T.page, T.text],
  ])("%s passes AA (4.5:1)", (_n, fg, bg) => expect(contrast(fg, bg)).toBeGreaterThanOrEqual(4.5));

  it("WHITE on the pink fails, which is why the primary button has dark text (the trap in a dark theme)", () => {
    expect(contrast(T.white, T.pink)).toBeLessThan(3);
    expect(contrast(T.white, T.cyan)).toBeLessThan(3);
    expect(contrast(T.white, T.green)).toBeLessThan(3);
  });

  it("controls and the focus ring meet 3:1 on every surface they sit on (WCAG 1.4.11)", () => {
    for (const surface of [T.page, T.surface, T.raised, T.studioPanel]) {
      expect(contrast(T.control, surface), `control border on ${surface}`).toBeGreaterThanOrEqual(3);
      expect(contrast(T.cyan, surface), `focus ring on ${surface}`).toBeGreaterThanOrEqual(3);
    }
  });

  it("the quiet card border is decoration and is allowed to be faint, but must still be visible from the page", () => {
    expect(contrast(T.quiet, T.page)).toBeGreaterThanOrEqual(1.3);
    expect(contrast(T.quiet, T.page)).toBeLessThan(3);          // if it ever reached 3:1 it would be shouting; controls use --color-control
  });

  it("the surfaces step up in lightness: page, card, raised", () => {
    expect(luminance(T.page)).toBeLessThan(luminance(T.surface));
    expect(luminance(T.surface)).toBeLessThan(luminance(T.raised));
  });

  it("SVG colours, which cannot read CSS variables, are the same colours as the tokens", () => {
    const chart = readFileSync(join(process.cwd(), "src/features/studio/components/SalesChart.tsx"), "utf8").toLowerCase();
    for (const hex of [T.pink, T.control, T.muted, T.studioBorder]) expect(chart, hex).toContain(hex.toLowerCase());
    const map = readFileSync(join(process.cwd(), "src/features/discovery/components/EventMap.tsx"), "utf8").toLowerCase();
    for (const hex of [T.pink, T.onAccent]) expect(map, hex).toContain(hex.toLowerCase());
    const layout = readFileSync(join(process.cwd(), "src/app/layout.tsx"), "utf8").toLowerCase();
    expect(layout).toContain(T.page.toLowerCase());
  });

  it("the night glow is capped so the faintest text keeps 4.5:1 on the BRIGHTEST point of it", () => {
    const rgb = (h: string) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
    const blend = (base: string, top: string, a: number) => "#" + rgb(base).map((v, i) => Math.round(v * (1 - a) + rgb(top)[i]! * a).toString(16).padStart(2, "0")).join("");
    // every rgba() stop of the glow, read from the stylesheet itself
    // the body glow block only, then each "rgba(r, g, b, a)" in it, found with plain string splitting (no regex to mis-escape)
    const block = css.slice(css.indexOf("body:not([data-area]) {"));
    const glow = block.slice(0, block.indexOf("}"));
    const stops = glow.split("rgba(").slice(1).map((part) => {
      const [r, g, b, a] = part.slice(0, part.indexOf(")")).split(",").map((n) => Number(n.trim()));
      return { hex: "#" + [r, g, b].map((n) => n!.toString(16).padStart(2, "0")).join(""), a: a! };
    });
    expect(stops.length, "the glow's colour stops").toBeGreaterThanOrEqual(3);
    for (const { hex, a } of stops) {
      const peak = blend(T.page, hex, a);
      expect(a, `alpha of ${hex}`).toBeLessThanOrEqual(0.16);
      expect(contrast(T.text, peak)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(T.muted, peak)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(T.faint, peak), `placeholder text on the glow of ${hex}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("the QR code stays black on white whatever the theme (a scanner needs that contrast)", () => {
    const qr = readFileSync(join(process.cwd(), "src/features/wallet/components/QrCode.tsx"), "utf8").toLowerCase();
    expect(qr).toContain('fill="#ffffff"');
    expect(qr).toContain('fill="#000000"');
    expect(contrast("#000000", "#FFFFFF")).toBeGreaterThanOrEqual(21);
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
