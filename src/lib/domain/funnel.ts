/** "42" (percent) of the step before, or null when there is nothing before it to compare to. Pure, so it is unit tested. */
export const stepRate = (n: number, before: number): number | null => (before <= 0 ? null : Math.round((n / before) * 100));
