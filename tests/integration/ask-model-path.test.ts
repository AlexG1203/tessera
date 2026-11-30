import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runSeed } from "../../scripts/seed";
import { askTessera } from "@/lib/ask";
import type { ModelClient } from "@/lib/ask/model";
import { clearVocabularyCache } from "@/lib/ask/vocab";
import { emptyModelFilters, type ModelFilters } from "@/lib/ask/types";

/**
 * ASK-I2: the model path through the REAL pipeline, with a stub client that returns what a correct model would return for the
 * five blueprint sentences (the "interpreted filters" column of the blueprint). Results must be IDENTICAL to rules mode.
 * Failures must fall back to the rules and say so. No network, no key.
 */
const NOW = new Date("2026-11-30T12:00:00+02:00");
const saved = { m: process.env.ASK_MODE, k: process.env.ANTHROPIC_API_KEY };

beforeAll(async () => {
  process.env.ASK_MODE = "model";
  process.env.ANTHROPIC_API_KEY = "stub-key-not-real";
  await runSeed({ reset: true, quiet: true, now: NOW });
  clearVocabularyCache();
});
afterAll(() => {
  if (saved.m === undefined) delete process.env.ASK_MODE; else process.env.ASK_MODE = saved.m;
  if (saved.k === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = saved.k;
});

const f = (over: Partial<ModelFilters>): ModelFilters => ({ ...emptyModelFilters(), ...over });
/** What a correct model returns for each sentence: SYMBOLIC dates, as the user wrote the places. */
const MODEL_SAYS: Record<string, ModelFilters> = {
  "electronic in Bucharest this weekend under 40 euros": f({ tags: ["electronic"], cities: ["Bucharest"], date_kind: "this_weekend", max_price_eur: 40 }),
  "something cultural in Cluj or Sibiu in January under 20 euros": f({ categories: ["culture"], cities: ["Cluj", "Sibiu"], date_kind: "month", date_month: 1, max_price_eur: 20 }),
  "tech conference in Bucharest or Timisoara": f({ categories: ["conference"], tags: ["tech"], cities: ["Bucharest", "Timisoara"] }),
  "running event in Brasov this spring": f({ tags: ["running"], cities: ["Brasov"], date_kind: "season", date_season: "spring" }),
  "jazz in Constanta": f({ tags: ["jazz"], cities: ["Constanta"] }),
};
const client = (reply: (q: string) => Promise<{ stop_reason: string | null; parsed_output: unknown }>): ModelClient => ({
  messages: { parse: (body) => reply(body.messages[0]!.content) },
});
const titles = (r: Awaited<ReturnType<typeof askTessera>>) => r.results.map((x) => x.event.title);

describe("ASK-I2: a correct model gives the SAME results as the rules, for all five sentences", () => {
  const EXPECTED: Record<string, string[]> = {
    "electronic in Bucharest this weekend under 40 euros": ["Nocturne: Warehouse 07", "Concrete Sunrise"],
    "something cultural in Cluj or Sibiu in January under 20 euros": ["Stage Left Comedy Night", "Old Town Jazz Nights"],
    "tech conference in Bucharest or Timisoara": ["Founders Summit RO", "Hyperlink Conf"],
    "running event in Brasov this spring": ["Midnight Run 10K"],
    "jazz in Constanta": [],
  };
  for (const [query, expected] of Object.entries(EXPECTED)) {
    it(query, async () => {
      const r = await askTessera(query, { now: NOW, client: client(async () => ({ stop_reason: "end_turn", parsed_output: MODEL_SAYS[query] })) });
      expect(r.mode).toBe("model");
      expect(r.fallbackReason).toBeNull();
      expect(titles(r)).toEqual(expected);
    });
  }

  it("the model says 'Cluj' and the SERVER resolves it to Cluj-Napoca (the model does not do the grounding)", async () => {
    const q = "something cultural in Cluj or Sibiu in January under 20 euros";
    const r = await askTessera(q, { now: NOW, client: client(async () => ({ stop_reason: "end_turn", parsed_output: MODEL_SAYS[q] })) });
    expect(r.filters.cities).toEqual(["Cluj-Napoca", "Sibiu"]);
    expect(r.filters).toMatchObject({ from: "2027-01-01", to: "2027-01-31", maxPriceCents: 2000 });
  });

  it("jazz in Constanta still gets the honest empty state with Old Town Jazz, never Saltwave", async () => {
    const q = "jazz in Constanta";
    const r = await askTessera(q, { now: NOW, client: client(async () => ({ stop_reason: "end_turn", parsed_output: MODEL_SAYS[q] })) });
    expect(r.empty?.suggestion?.example.title).toBe("Old Town Jazz Nights");
    expect(JSON.stringify(r)).not.toMatch(/Saltwave/);
  });
});

describe("the model can only ever contribute filters", () => {
  it("a model that invents a tag, a city and a 'result' list changes nothing but the (dropped) tag", async () => {
    const q = "jazz in Sibiu";
    const lying = { ...f({ tags: ["jazz", "free-money"], cities: ["Sibiu", "Atlantis"] }), events: [{ title: "Fake Event", price: 0 }] };
    const strictRejects = await askTessera(q, { now: NOW, client: client(async () => ({ stop_reason: "end_turn", parsed_output: lying })) });
    // the extra key makes the object invalid, so the pipeline falls back to the rules and still answers correctly
    expect(strictRejects.mode).toBe("rules_fallback");
    expect(strictRejects.fallbackReason).toBe("schema");
    expect(titles(strictRejects)).toEqual(["Old Town Jazz Nights"]);
    expect(JSON.stringify(strictRejects)).not.toMatch(/Fake Event/);

    const justTags = await askTessera(q, { now: NOW, client: client(async () => ({ stop_reason: "end_turn", parsed_output: f({ tags: ["jazz", "free-money"], cities: ["Sibiu", "Atlantis"] }) })) });
    expect(justTags.mode).toBe("model");
    expect(justTags.filters.tags).toEqual(["jazz"]);
    expect(justTags.filters.unknownCities).toEqual(["Atlantis"]);
    expect(justTags.notes).toContain("Ignored: free-money");
    expect(titles(justTags)).toEqual([]); // Atlantis has no events: honestly nothing, not a quiet widening
  });
});

describe("any model failure falls back to the rules and the result says so", () => {
  const FAILURES: Array<[string, () => Promise<{ stop_reason: string | null; parsed_output: unknown }>, string]> = [
    ["a refusal", async () => ({ stop_reason: "refusal", parsed_output: null }), "refusal"],
    ["malformed output", async () => ({ stop_reason: "end_turn", parsed_output: { nonsense: true } }), "schema"],
    ["a truncated answer", async () => ({ stop_reason: "max_tokens", parsed_output: null }), "invalid_json"],
    ["an API error", async () => { throw new Error("503"); }, "api_error"],
    ["a timeout", async () => { throw Object.assign(new Error("aborted"), { name: "AbortError" }); }, "timeout"],
  ];
  it.each(FAILURES)("%s", async (_n, reply, reason) => {
    const lines: Array<Record<string, unknown>> = [];
    const r = await askTessera("running event in Brasov this spring", { now: NOW, client: client(reply), log: (l) => lines.push(l) });
    expect(r.mode).toBe("rules_fallback");
    expect(r.fallbackReason).toBe(reason);
    expect(titles(r)).toEqual(["Midnight Run 10K"]); // the visitor still gets the right answer
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ ask: "model_call", ok: false, reason });
    expect(JSON.stringify(lines)).not.toMatch(/Brasov|running/); // the sentence is never logged
  });
});
