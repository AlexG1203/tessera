/**
 * Deterministic cover art (blueprint section 9: "a deterministic color-field fallback when an image is missing").
 * The same title always yields the same cover, with no network and no image file: a warm color field, a large initial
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

// Six palettes drawn from the design tokens. Every ink/background pair keeps at least 4.5:1 contrast (tested).
export const PALETTES = [
  { background: "#C23B1F", ink: "#FFFFFF", accent: "#F6F2EA" }, // terracotta
  { background: "#14110F", ink: "#F6F2EA", accent: "#C23B1F" }, // ink
  { background: "#2D3DB4", ink: "#FFFFFF", accent: "#E9E1D2" }, // lapis
  { background: "#E9E1D2", ink: "#14110F", accent: "#C23B1F" }, // sand
  { background: "#1F7A4D", ink: "#FFFFFF", accent: "#F6F2EA" }, // success green
  { background: "#5B544C", ink: "#F6F2EA", accent: "#E9E1D2" }, // warm grey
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
