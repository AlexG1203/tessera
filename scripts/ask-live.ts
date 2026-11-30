// `npm run ask:live`: runs the five blueprint sentences through the REAL model (ASK_MODE=model) and the rules, and prints both, so a
// person can compare them. It needs ANTHROPIC_API_KEY, spends a few cents, and reads the local database. Never prints a key.
import { createRequire } from "node:module";

async function main() {
  if (process.env.APP_ENV === "production") throw new Error("ask:live refuses to run in production");
  if (!process.env.ANTHROPIC_API_KEY?.trim()) {
    console.error("ANTHROPIC_API_KEY is not set in .env.local, so there is no live model to try. Ask still works in rules mode.");
    process.exit(1);
  }
  // `server-only` exists to stop browser bundles importing server code; in a plain Node script it would throw, so it is stubbed here.
  const require = createRequire(import.meta.url);
  require.cache[require.resolve("server-only")] = { id: "server-only", filename: "server-only", loaded: true, exports: {}, children: [], paths: [] } as unknown as NodeJS.Module;
  process.env.ASK_MODE = "model"; // read once, when the environment is first validated
  const { askTessera } = await import("@/lib/ask");
  const { ask: askWithRules } = await import("@/lib/ask/engine");
  const { ASK_EXAMPLES } = await import("@/lib/ask/examples");

  let failed = 0;
  for (const q of ASK_EXAMPLES) {
    const rules = await askWithRules(q);
    const lines: Record<string, unknown>[] = [];
    const live = await askTessera(q, { log: (l) => lines.push(l) });
    const titles = (r: typeof live) => r.results.map((x) => x.event.title);
    const same = JSON.stringify(titles(rules)) === JSON.stringify(titles(live));
    console.log(`\n"${q}"`);
    console.log(`  mode ${live.mode}${live.fallbackReason ? ` (fell back: ${live.fallbackReason})` : ""}${lines.length ? `, ${lines.map((l) => `${l.ms} ms`).join("")}` : ""}`);
    console.log(`  model : ${titles(live).join(" | ") || "(nothing)"}`);
    console.log(`  rules : ${titles(rules).join(" | ") || "(nothing)"}${same ? "   [same]" : "   [DIFFERENT]"}`);
    if (live.mode !== "model") failed++;
  }
  if (failed) { console.error(`\n${failed} of ${ASK_EXAMPLES.length} sentences fell back to the rules.`); process.exit(2); }
  console.log("\nAll sentences were answered by the model.");
}
main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
