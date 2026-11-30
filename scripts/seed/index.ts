import { Client } from "pg";
import { seedCatalog, type SeededWorld } from "./catalog";
import { computeShiftWeeks } from "./dates";
import { seedHistory } from "./history";
import { finishHistory } from "./finish";
import { report, runAssertions } from "./assertions";

/**
 * `npm run seed`: build the demo world on an EMPTY database. Refuses anything that is not a demo/local database.
 * (`npm run seed:reset` wipes first via demo_reset().) Never runs in production, never against a remote host unless allowed.
 */
export interface SeedOptions { reset?: boolean; now?: Date; quiet?: boolean; history?: boolean }

export async function runSeed(opts: SeedOptions = {}): Promise<SeededWorld> {
  const appEnv = process.env.APP_ENV ?? "local";
  if (appEnv === "production") throw new Error("Refusing to seed: APP_ENV=production");
  const url = process.env.SUPABASE_DB_URL;
  if (!url) throw new Error("SUPABASE_DB_URL is not set");
  const host = new URL(url).hostname;
  const deny = (process.env.SEED_DENY_HOSTS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (deny.includes(host)) throw new Error(`Refusing to seed: host ${host} is on SEED_DENY_HOSTS`);

  const log = (m: string) => { if (!opts.quiet) console.log(`  ${m}`); };
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    // The database decides what it is. An explicit row means a deliberately prepared demo/local database; with NO row,
    // app_env() answers production and we refuse (safe default). The seed marks a local/demo database ONLY when APP_ENV says so.
    const declared = (await client.query("select value from app_settings where key = 'environment'")).rows[0]?.value as string | undefined;
    if (declared === "production") throw new Error("Refusing to seed: the database says it is a production environment");
    if (!declared) {
      if (appEnv !== "local" && appEnv !== "demo") throw new Error("Refusing to seed: the database has no environment marker and APP_ENV is not local/demo");
      await client.query("insert into app_settings (key, value) values ('environment', $1) on conflict (key) do update set value = excluded.value", [appEnv]);
    }

    if (opts.reset) {
      log("resetting: demo_reset()");
      await client.query("select public.demo_reset()");
    } else {
      const n = (await client.query("select (select count(*) from events) + (select count(*) from profiles) as n")).rows[0].n as string;
      if (Number(n) > 0) throw new Error("Refusing to seed a non-empty database. Run `npm run seed:reset` to wipe it first.");
    }

    const shift = computeShiftWeeks(opts.now ?? new Date());
    log(`calendar shift: ${shift} week(s)`);
    await client.query("begin");
    try {
      const password = process.env.SEED_DEMO_PASSWORD ?? "Demo!2026";
      const world = await seedCatalog({ client, shiftWeeks: shift, password, log });
      await client.query("commit");
      if (opts.history !== false) {
        const now = opts.now ?? new Date();
        const history = await seedHistory({ client, world, now, shiftWeeks: shift, password, log });
        await finishHistory({ client, world, now, shiftWeeks: shift, refunds: history.refunds, log });
        // The history was just inserted by thousands of statements, and autovacuum has not looked at it yet, so the planner believes
        // these tables are nearly empty and picks nested loops that run for MINUTES at real size (this stalled whole test runs).
        // One ANALYZE gives it real row counts before the assertions (and every query after them) run.
        await client.query("analyze events, ticket_types, orders, order_items, payments, tickets, check_ins, refunds, inventory_holds, inventory_hold_items");
        if (opts.now) await client.query("select set_config('app.now_override', $1, false)", [opts.now.toISOString()]);
        const results = await runAssertions(client, { shiftWeeks: shift });
        if (opts.now) await client.query("select set_config('app.now_override', '', false)");
        if (!opts.quiet) console.log(report(results));
        const failed = results.filter((r) => !r.ok);
        if (failed.length) throw new Error(`${failed.length} seed assertion(s) failed: ${failed.map((f) => f.id).join(", ")}`);
      }
      return world;
    } catch (e) {
      await client.query("rollback");
      throw e;
    }
  } finally {
    await client.end();
  }
}

if (require.main === module) {
  const reset = process.argv.includes("--reset");
  const t0 = Date.now();
  runSeed({ reset })
    .then(() => console.log(`seed v1 done in ${((Date.now() - t0) / 1000).toFixed(1)}s`))
    .catch((e) => { console.error("SEED FAILED:", e.message); process.exit(1); });
}
