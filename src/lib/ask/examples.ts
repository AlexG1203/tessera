/**
 * The five demo sentences from the blueprint double as suggestions, so a first-time visitor sees what is possible.
 * A plain module (not a "use client" file) so server pages and client components can both import the real array: a value
 * exported from a client module reaches a server component as an opaque reference, not as data.
 */
export const ASK_EXAMPLES = [
  "electronic in Bucharest this weekend under 40 euros",
  "something cultural in Cluj or Sibiu in January under 20 euros",
  "tech conference in Bucharest or Timisoara",
  "running event in Brasov this spring",
  "jazz in Constanta",
] as const;
