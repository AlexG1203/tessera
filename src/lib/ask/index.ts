import "server-only";
import { getEnv } from "@/lib/config/env";
import { answer, ask as askWithRules, type AskResult } from "./engine";
import { modelFilters, type ModelClient } from "./model";
import { resolveFilters } from "./resolve";
import { cleanQuery, interpretWithRules } from "./rules";
import { loadVocabulary } from "./vocab";

export type { AskResult } from "./engine";

/**
 * The single entry point for a sentence. If the model is configured it is tried first, with the 3 second budget; ANY failure
 * (timeout, refusal, bad JSON, wrong shape, API error) falls back to the rules interpreter, and the result says so. The
 * rules path alone is a complete product, so there is no state in which a visitor gets an error instead of results.
 * `log` receives one metric line per call: mode, reason, latency. Never the sentence itself.
 */
export async function askTessera(rawQuery: string, opts: { now?: Date; client?: ModelClient; log?: (line: Record<string, unknown>) => void } = {}): Promise<AskResult> {
  const now = opts.now ?? new Date();
  const env = getEnv();
  if (env.ASK_MODE !== "model") return askWithRules(rawQuery, now);

  const { text, truncated } = cleanQuery(rawQuery);
  const vocab = await loadVocabulary();
  const outcome = await modelFilters(text, vocab, now, { client: opts.client });
  opts.log?.({ ask: "model_call", ok: outcome.ok, reason: outcome.ok ? null : outcome.reason, ms: outcome.ms });

  if (!outcome.ok) {
    const r = interpretWithRules(text, vocab);
    const resolution = resolveFilters(r.filters, vocab, now, { unknownCities: r.unknownCities, leftover: r.leftover });
    return answer({ query: text, truncated, mode: "rules_fallback", fallbackReason: outcome.reason, resolution, now });
  }
  // The model's cities are matched by the server; a city it names that has no events becomes an unknown city there.
  const resolution = resolveFilters(outcome.filters, vocab, now, { leftover: text });
  return answer({ query: text, truncated, mode: "model", fallbackReason: null, resolution, now });
}
