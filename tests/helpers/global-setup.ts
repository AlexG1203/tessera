import { Client } from "pg";

/**
 * Runs once before the integration suite: wipe leftover rows from earlier (possibly aborted) runs so every
 * run starts from the same empty database, and mark this database as non-production so the test clock works.
 * Safe by construction: refuses anything that is not a loopback host.
 */
export default async function setup() {
  const url = process.env.SUPABASE_DB_URL;
  if (!url) return; // unit tests do not need a database
  const host = new URL(url).hostname;
  if (!["127.0.0.1", "localhost", "::1"].includes(host)) throw new Error(`Refusing to reset a non-local database: ${host}`);
  const c = new Client({ connectionString: url });
  await c.connect();
  try {
    await c.query("insert into app_settings values ('environment','local') on conflict (key) do update set value = excluded.value");
    await c.query("select public.demo_reset()");
  } finally {
    await c.end();
  }
}
