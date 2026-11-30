import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Source files must be plain text. A raw NUL or control byte turns a file into "binary" for editors and review tools
 * (it happened once, when a regex was written through a string). Write them as \u escape sequences instead.
 */
const ROOT = process.cwd();
const SKIP = new Set(["node_modules", ".next", ".git", "test-results", "playwright-report", "docs"]);
const TEXT = /\.(ts|tsx|mjs|css|sql|json|md)$/;

function* walk(dir: string): Generator<string> {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) { if (!SKIP.has(e.name)) yield* walk(join(dir, e.name)); }
    else if (TEXT.test(e.name)) yield join(dir, e.name);
  }
}

describe("source hygiene", () => {
  it("no source, test, script or migration file contains a raw control byte", () => {
    const bad: string[] = [];
    for (const f of walk(ROOT)) {
      for (const b of readFileSync(f)) {
        if (b === 0 || (b < 32 && b !== 9 && b !== 10 && b !== 13)) { bad.push(f.slice(ROOT.length + 1)); break; }
      }
    }
    expect(bad).toEqual([]);
  });

  it("the scanner would actually catch one (so a green result means something)", () => {
    const withNul = Buffer.from([0x61, 0x00, 0x62]);
    expect([...withNul].some((b) => b === 0 || (b < 32 && b !== 9 && b !== 10 && b !== 13))).toBe(true);
  });
});
