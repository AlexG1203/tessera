/**
 * Sales pace (plan 35.2): a plain linear target, never a forecast. Mirrors the arithmetic in the SQL function
 * `studio_overview`. target(t) = total active quantity x clamp((t - salesStart) / (salesEnd - salesStart), 0, 1).
 * A sold count of at least 105% of the target is "ahead", under 95% is "behind", anything between is "on pace".
 */
export type PaceState = "ahead" | "on_pace" | "behind";

export function paceTarget(totalActive: number, salesStartMs: number | null, salesEndMs: number | null, nowMs: number): number {
  if (salesStartMs === null || salesEndMs === null || salesEndMs <= salesStartMs) return totalActive; // no window: the whole stock is the target
  const frac = Math.max(0, Math.min(1, (nowMs - salesStartMs) / (salesEndMs - salesStartMs)));
  return totalActive * frac;
}

export function paceState(sold: number, target: number): PaceState {
  if (sold >= 1.05 * target) return "ahead";
  if (sold < 0.95 * target) return "behind";
  return "on_pace";
}

/** One sentence from the numbers, no recommendation. */
export function paceSentence(state: PaceState, sold: number, target: number): string {
  const t = Math.round(target);
  const gap = Math.abs(Math.round(sold - target));
  if (state === "ahead") return `${gap.toLocaleString("en")} tickets ahead of a linear sales target`;
  if (state === "behind") return `${gap.toLocaleString("en")} tickets behind a linear sales target`;
  return `In line with a linear sales target (about ${t.toLocaleString("en")} to date)`;
}
