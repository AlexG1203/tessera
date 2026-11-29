import { describe, expect, it } from "vitest";
import { allInCents, feeCents, formatEuro, lineTotals } from "@/lib/domain/pricing";

describe("T11 — fee and totals (integer cents, half-up)", () => {
  it("matches the blueprint example: face 28.00 becomes 29.52", () => {
    expect(feeCents(2800)).toBe(152);
    expect(allInCents(2800)).toBe(2952);
  });

  it("reproduces every all-in price in the blueprint catalog from its whole-euro face price", () => {
    const catalog: Array<[number, number]> = [
      [12, 1288], [14, 1496], [15, 1600], [18, 1912], [22, 2328], [25, 2640], [28, 2952], [30, 3160],
      [35, 3680], [38, 3992], [40, 4200], [45, 4720], [55, 5760], [75, 7840], [85, 8880], [90, 9400],
      [120, 12520], [180, 18760], [260, 27080],
    ];
    for (const [faceEuro, allIn] of catalog) expect(allInCents(faceEuro * 100), `face €${faceEuro}`).toBe(allIn);
  });

  it("rounds half up at the boundary", () => {
    expect(feeCents(1250)).toBe(90); // 4% of 12.50 = 0.50 exactly
    expect(feeCents(1237)).toBe(40 + 49); // 49.48 -> 49
    expect(feeCents(1238)).toBe(40 + 50); // 49.52 -> 50
    expect(feeCents(0)).toBe(40);
  });

  it("total = subtotal + fee - discount", () => {
    expect(lineTotals(2800, 3)).toEqual({ subtotal: 8400, fees: 456, discount: 0, total: 8856 });
    expect(lineTotals(2800, 1, 100).total).toBe(2852);
  });

  it("rejects non-integer or negative input", () => {
    expect(() => feeCents(12.5)).toThrow(RangeError);
    expect(() => feeCents(-1)).toThrow(RangeError);
    expect(() => lineTotals(1000, 0)).toThrow(RangeError);
  });

  it("formats euros with thousands separators", () => {
    expect(formatEuro(2952)).toBe("€29.52");
    expect(formatEuro(120000)).toBe("€1,200.00");
    expect(formatEuro(5)).toBe("€0.05");
  });
});
