import { Client } from "pg";
import { seedCatalog, type SeededWorld } from "./catalog";
import { computeShiftWeeks } from "./dates";

/**
 * `npm run seed`: build the demo world on an EMPTY database. Refuses anything that is not a demo/local database.
 * (`npm run seed:reset` wipes first via demo_reset().) Never runs in production, never against a remote host unless allowed.
 */
export interface SeedOptions { reset?: boolean; now?: Date; quiet?: boolean }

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
    const env = (await client.query("select public.app_env() as e")).rows[0].e as string;
    if (env === "production") throw new Error("Refusing to seed: the database says it is a production environment");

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
      const world = await seedCatalog({ client, shiftWeeks: shift, password: process.env.SEED_DEMO_PASSWORD ?? "Demo!2026", log });
      await client.query("commit");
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
