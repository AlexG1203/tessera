import { describe, expect, it } from "vitest";
import { stepRate } from "../../src/lib/domain/funnel";

describe("funnel step rate", () => {
  it("is the share of the step before, rounded to a whole percent", () => {
    expect(stepRate(1, 3)).toBe(33);
    expect(stepRate(2, 3)).toBe(67);
    expect(stepRate(3, 3)).toBe(100);
    expect(stepRate(0, 5)).toBe(0);
    expect(stepRate(1, 200)).toBe(1);
  });
  it("is null, never NaN or Infinity, when there is nothing before it", () => {
    expect(stepRate(0, 0)).toBeNull();
    expect(stepRate(5, 0)).toBeNull();
    expect(stepRate(5, -1)).toBeNull();
  });
});
