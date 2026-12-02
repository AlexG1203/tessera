/**
 * Deterministic cover art (blueprint section 9: "a deterministic color-field fallback when an image is missing").
 * The same title always yields the same cover, with no network and no image file: a night-coloured field, a large initial
 * and a mosaic of tiles that echoes the Tessera logo. Pure functions so they are testable.
 */
export interface CoverStyle {
  background: string;
  ink: string;
  accent: string;
  initial: string;
  /** 0..1 pseudo-random numbers, stable per title, used to place the mosaic tiles */
  seed: number[];
}

// Eight night-time palettes, taken from the same festival photograph as the design tokens: three flat neons (pink, cyan, green), a violet, and four
// deep-coloured fields with a neon accent. Every ink/background pair keeps at least 4.5:1 contrast (tested); the accent colours the decorative mosaic tiles.
export const PALETTES = [
  { background: "#FF7AD9", ink: "#0A0A0C", accent: "#FFFFFF" }, // hot pink
  { background: "#0A0A0C", ink: "#F5F5F7", accent: "#FF7AD9" }, // black and pink
  { background: "#2DE2FF", ink: "#0A0A0C", accent: "#0A0A0C" }, // cyan
  { background: "#3DFF9A", ink: "#0A0A0C", accent: "#0A0A0C" }, // green
  { background: "#A98BFF", ink: "#0A0A0C", accent: "#FFFFFF" }, // violet
  { background: "#1C1030", ink: "#F5F5F7", accent: "#2DE2FF" }, // deep purple and cyan
  { background: "#06222B", ink: "#F5F5F7", accent: "#3DFF9A" }, // deep teal and green
  { background: "#2A0F24", ink: "#F5F5F7", accent: "#FF7AD9" }, // deep magenta and pink
] as const;

/** FNV-1a: tiny, fast, well distributed, no dependencies. */
export function hashString(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function coverFor(title: string): CoverStyle {
  const h = hashString(title.trim().toLowerCase());
  const palette = PALETTES[h % PALETTES.length]!;
  let x = h || 1;
  const seed = Array.from({ length: 12 }, () => {
    x ^= x << 13; x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5; x >>>= 0;
    return (x % 1000) / 1000;
  });
  const initial = (title.trim().match(/[\p{L}\p{N}]/u)?.[0] ?? "T").toUpperCase();
  return { ...palette, initial, seed };
}
