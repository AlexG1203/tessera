import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { getEnv } from "@/lib/config/env";
import { TZ } from "@/lib/domain/dates";
import { buildSystemPrompt } from "./prompt";
import { ModelFiltersSchema, type FallbackReason, type ModelFilters, type Vocabulary } from "./types";

export type ModelOutcome = { ok: true; filters: ModelFilters; ms: number } | { ok: false; reason: FallbackReason; ms: number };

/** The slice of the SDK this module needs, so a test can substitute a stub and never touch the network. */
export interface ModelClient {
  messages: {
    parse(
      body: {
        model: string; max_tokens: number; system: string; messages: Array<{ role: "user"; content: string }>;
        output_config: { effort: "low"; format: ReturnType<typeof zodOutputFormat<typeof ModelFiltersSchema>> };
      },
      options: { signal: AbortSignal },
    ): Promise<{ stop_reason: string | null; parsed_output: unknown }>;
  };
}

const weekdayOf = (now: Date) => new Intl.DateTimeFormat("en-GB", { weekday: "long", timeZone: TZ }).format(now);

function isTimeout(e: unknown): boolean {
  const name = e instanceof Error ? e.name : "";
  const msg = e instanceof Error ? e.message.toLowerCase() : "";
  return name === "AbortError" || name === "TimeoutError" || name === "APIConnectionTimeoutError" || msg.includes("timed out") || msg.includes("aborted");
}

function realClient(apiKey: string, timeoutMs: number): ModelClient {
  // maxRetries 0: a retry would blow the latency budget; the rules fallback is the retry.
  return new Anthropic({ apiKey, maxRetries: 0, timeout: timeoutMs }) as unknown as ModelClient;
}

/**
 * Ask the model for a filter object. NEVER throws: every failure is a typed reason, and the caller falls back to the rules.
 * Whatever comes back is validated against the strict schema here, on top of the SDK's own parsing.
 * What the model is never given: event names, prices, availability or ids. What it can never return: anything but filters.
 */
export async function modelFilters(
  query: string,
  vocab: Vocabulary,
  now: Date,
  deps: { client?: ModelClient; timeoutMs?: number } = {},
): Promise<ModelOutcome> {
  const env = getEnv();
  const started = Date.now();
  const took = () => Date.now() - started;
  if (env.ASK_MODE !== "model") return { ok: false, reason: "disabled", ms: 0 };
  if (!deps.client && !env.ANTHROPIC_API_KEY) return { ok: false, reason: "no_key", ms: 0 };

  const timeout = deps.timeoutMs ?? env.ASK_TIMEOUT_MS;
  const client = deps.client ?? realClient(env.ANTHROPIC_API_KEY!, timeout);
  try {
    const res = await client.messages.parse(
      {
        model: env.ANTHROPIC_MODEL,
        max_tokens: 2048, // thinking is always on for this model, plus a ~150 token object
        system: buildSystemPrompt(vocab, now.toISOString(), weekdayOf(now)),
        messages: [{ role: "user", content: query }],
        output_config: { effort: "low", format: zodOutputFormat(ModelFiltersSchema) },
      },
      { signal: AbortSignal.timeout(timeout) },
    );
    if (res.stop_reason === "refusal") return { ok: false, reason: "refusal", ms: took() };
    if (res.stop_reason === "max_tokens") return { ok: false, reason: "invalid_json", ms: took() };
    if (res.parsed_output == null) return { ok: false, reason: "schema", ms: took() };
    const strict = ModelFiltersSchema.safeParse(res.parsed_output);
    return strict.success ? { ok: true, filters: strict.data, ms: took() } : { ok: false, reason: "schema", ms: took() };
  } catch (e) {
    return { ok: false, reason: isTimeout(e) ? "timeout" : "api_error", ms: took() };
  }
}
