// Dev check: run the seed as if today were later, and confirm weekdays and assertions survive the shift.
import { runSeed } from "./seed";
import { Client } from "pg";
import { runAssertions } from "./seed/assertions";

async function main() {
  const days = Number(process.argv[2] ?? 14);
  const now = new Date(Date.parse("2026-11-30T12:00:00+02:00") + days * 86_400_000);
  await runSeed({ reset: true, quiet: true, now });
  const c = new Client({ connectionString: process.env.SUPABASE_DB_URL });
  await c.connect();
  const ev = (await c.query("select slug, to_char(starts_at at time zone 'Europe/Bucharest','YYYY-MM-DD Dy HH24:MI') s from events where slug in ('nocturne-warehouse-07','stage-left-comedy-night','midnight-run-10k') order by slug")).rows;
  console.log(`seeded as if today were ${now.toISOString().slice(0, 10)} (+${days} days)`);
  for (const e of ev) console.log("  ", e.slug.padEnd(26), e.s);
  await c.query("select set_config('app.now_override', $1, false)", [now.toISOString()]); // same simulated clock as the seed
  const res = await runAssertions(c, { shiftWeeks: Math.round(days / 7) });
  console.log(res.every((r) => r.ok) ? "  all assertions pass" : "  FAILED: " + res.filter((r) => !r.ok).map((r) => r.id).join(","));
  await c.end();
}
main().catch((e) => { console.error("ERR", e.message); process.exit(1); });
