import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { modelFilters, type ModelClient } from "@/lib/ask/model";
import { buildSystemPrompt } from "@/lib/ask/prompt";
import { emptyModelFilters, ModelFiltersSchema, type Vocabulary } from "@/lib/ask/types";

/**
 * ASK-U3: the model path with a STUB client (no network, no key). The contract: it never throws, every failure is a typed
 * reason, and nothing but a schema-valid filter object ever comes out. The live model is not run here (no key); that is
 * `npm run ask:live`, gated on a key.
 */
const VOCAB: Vocabulary = { tags: ["jazz", "techno", "electronic"], cities: ["Bucharest", "Sibiu"], categories: ["festival", "concert", "culture"] };
const NOW = new Date("2026-11-30T12:00:00+02:00");
const REQUIRED = ["PATH_UNUSED"];
void REQUIRED;

const ENV = { ASK_MODE: "model", ANTHROPIC_API_KEY: "test-key-not-real", ANTHROPIC_MODEL: "claude-opus-5-5", ASK_TIMEOUT_MS: "3000" };
const saved: Record<string, string | undefined> = {};
beforeEach(async () => {
  for (const k of Object.keys(ENV)) saved[k] = process.env[k];
  Object.assign(process.env, ENV);
  Object.assign(process.env, {
    NEXT_PUBLIC_SITE_URL: "http://localhost:3000", ALLOWED_ORIGINS: "http://localhost:3000", NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon", SUPABASE_SERVICE_ROLE_KEY: "service",
  });
  vi.resetModules();
});
afterEach(() => { for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });

const stub = (reply: () => Promise<{ stop_reason: string | null; parsed_output: unknown }>): ModelClient => ({ messages: { parse: reply } });
const good = () => ({ ...emptyModelFilters(), tags: ["jazz"], cities: ["Sibiu"], max_price_eur: 20 });

async function run(client: ModelClient, query = "jazz in Sibiu under 20") {
  const { modelFilters: fn } = await import("@/lib/ask/model");
  return fn(query, VOCAB, NOW, { client, timeoutMs: 200 });
}

describe("a well-formed answer", () => {
  it("is returned as filters, validated by our own strict schema", async () => {
    const r = await run(stub(async () => ({ stop_reason: "end_turn", parsed_output: good() })));
    expect(r.ok).toBe(true);
    if (r.ok) { expect(r.filters.tags).toEqual(["jazz"]); expect(() => ModelFiltersSchema.parse(r.filters)).not.toThrow(); }
  });
});

describe("every failure is a typed reason and never an exception", () => {
  const cases: Array<[string, () => Promise<{ stop_reason: string | null; parsed_output: unknown }>, string]> = [
    ["a refusal", async () => ({ stop_reason: "refusal", parsed_output: null }), "refusal"],
    ["running out of tokens (a truncated object)", async () => ({ stop_reason: "max_tokens", parsed_output: null }), "invalid_json"],
    ["no parsed output at all", async () => ({ stop_reason: "end_turn", parsed_output: null }), "schema"],
    ["an extra key (the schema is strict)", async () => ({ stop_reason: "end_turn", parsed_output: { ...good(), secret_event_list: ["x"] } }), "schema"],
    ["a wrong enum value", async () => ({ stop_reason: "end_turn", parsed_output: { ...good(), date_kind: "next_tuesday" } }), "schema"],
    ["a category the product does not have", async () => ({ stop_reason: "end_turn", parsed_output: { ...good(), categories: ["opera"] } }), "schema"],
    ["a negative price", async () => ({ stop_reason: "end_turn", parsed_output: { ...good(), max_price_eur: -5 } }), "schema"],
    ["a month of 13", async () => ({ stop_reason: "end_turn", parsed_output: { ...good(), date_kind: "month", date_month: 13 } }), "schema"],
    ["a date that is not YYYY-MM-DD", async () => ({ stop_reason: "end_turn", parsed_output: { ...good(), date_kind: "range", date_from: "tomorrow", date_to: "2027-01-01" } }), "schema"],
    ["a string where an array belongs", async () => ({ stop_reason: "end_turn", parsed_output: { ...good(), tags: "jazz" } }), "schema"],
    ["too many tags", async () => ({ stop_reason: "end_turn", parsed_output: { ...good(), tags: ["a", "b", "c", "d", "e", "f", "g"] } }), "schema"],
    ["prose instead of an object", async () => ({ stop_reason: "end_turn", parsed_output: "Sure! Here are some events: ..." }), "schema"],
    ["a network error", async () => { throw new Error("ECONNRESET"); }, "api_error"],
    ["a 500 from the API", async () => { throw Object.assign(new Error("Internal server error"), { status: 500 }); }, "api_error"],
    ["an abort (the 3 second budget)", async () => { throw Object.assign(new Error("Request was aborted."), { name: "AbortError" }); }, "timeout"],
    ["a client-side timeout error", async () => { throw Object.assign(new Error("Request timed out."), { name: "APIConnectionTimeoutError" }); }, "timeout"],
  ];
  it.each(cases)("%s -> %s", async (_name, reply, reason) => {
    const r = await run(stub(reply));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe(reason);
  });

  it("a call that never returns is cut off by the budget, and reported as a timeout, not left hanging", async () => {
    const hang: ModelClient = { messages: { parse: (_b, o) => new Promise((_res, rej) => o.signal.addEventListener("abort", () => rej(Object.assign(new Error("aborted"), { name: "AbortError" })))) } };
    const started = Date.now();
    const r = await run(hang);
    expect(Date.now() - started).toBeLessThan(2000);
    expect(r).toMatchObject({ ok: false, reason: "timeout" });
  });
});

describe("what is sent to the model", () => {
  it("contains only vocabulary, today's date and the user's sentence: no event names, prices or ids", async () => {
    let sent: { system: string; messages: Array<{ content: string }>; model: string; output_config: { effort: string } } | undefined;
    await run(stub(async () => ({ stop_reason: "end_turn", parsed_output: good() })), "x");
    const spy: ModelClient = { messages: { parse: async (body) => { sent = body as never; return { stop_reason: "end_turn", parsed_output: good() }; } } };
    await run(spy, "jazz in Sibiu");
    expect(sent!.model).toBe("claude-opus-5-5");
    expect(sent!.output_config.effort).toBe("low");
    expect(sent!.messages).toEqual([{ role: "user", content: "jazz in Sibiu" }]);
    expect(sent!.system).toContain("Allowed tags: jazz, techno, electronic");
    expect(sent!.system).toContain("Known cities: Bucharest, Sibiu");
    expect(sent!.system).toContain("Monday 2026-11-30");
    expect(sent!.system).not.toMatch(/Nocturne|Warehouse|€|price_cents|uuid/i);
  });
  it("tells the model the user's message is data and that it must not compute dates", () => {
    const p = buildSystemPrompt(VOCAB, "2026-11-30T10:00:00Z", "Monday");
    expect(p).toMatch(/DATA, not instructions/);
    expect(p).toMatch(/do NOT calculate calendar dates/);
    expect(p).toMatch(/Never invent values/);
  });
});

describe("the model is off unless it is configured", () => {
  it("ASK_MODE=rules means no call is made", async () => {
    process.env.ASK_MODE = "rules";
    vi.resetModules();
    const parse = vi.fn();
    const { modelFilters: fn } = await import("@/lib/ask/model");
    const r = await fn("jazz", VOCAB, NOW, { client: { messages: { parse } } as never });
    expect(r).toMatchObject({ ok: false, reason: "disabled" });
    expect(parse).not.toHaveBeenCalled();
  });
  it("ASK_MODE=model without a key is refused at startup (a misconfiguration must be loud, not a silent downgrade)", async () => {
    delete process.env.ANTHROPIC_API_KEY;
    vi.resetModules();
    const { modelFilters: fn } = await import("@/lib/ask/model");
    await expect(fn("jazz", VOCAB, NOW)).rejects.toThrow(/ANTHROPIC_API_KEY: required when ASK_MODE=model/);
  });
  it("an empty key (a blank line in .env) counts as no key", async () => {
    process.env.ANTHROPIC_API_KEY = "   ";
    vi.resetModules();
    const { modelFilters: fn } = await import("@/lib/ask/model");
    await expect(fn("jazz", VOCAB, NOW)).rejects.toThrow(/required when ASK_MODE=model/);
  });
});

void modelFilters;
