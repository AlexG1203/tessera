import { Client } from "pg";
import { runSeed } from "../../scripts/seed";

/**
 * The browser suite needs the demo world (seven identities, the catalog). The integration suite needs an EMPTY database
 * and wipes it on every run, so the two used to break each other depending on which ran last. The E2E run therefore
 * builds its own world first: reset, then seed. Local database only; runSeed() refuses production and non-demo databases.
 */
export default async function globalSetup() {
  await runSeed({ reset: true, quiet: true });
  await giveRaduADemoPassword();
}

/**
 * The seed gives its synthetic buyers random passwords (nobody should be able to sign in as one). The wallet tests need
 * ONE of them, Radu, whose ticket is the seeded refunded one. His password is set here, for the test run only, and only on
 * a loopback database; it is not part of the seed and never exists in any other environment.
 */
async function giveRaduADemoPassword() {
  const url = process.env.SUPABASE_DB_URL;
  if (!url) throw new Error("SUPABASE_DB_URL is required for the browser suite");
  const host = new URL(url).hostname;
  if (!["127.0.0.1", "localhost", "::1"].includes(host)) throw new Error(`Refusing to touch a non-local database: ${host}`);
  const c = new Client({ connectionString: url });
  await c.connect();
  try {
    const r = await c.query(
      "update auth.users set encrypted_password = extensions.crypt($1, extensions.gen_salt('bf')) where email = 'radu@seed.demo.test'",
      [process.env.SEED_DEMO_PASSWORD ?? "Demo!2026"],
    );
    if (r.rowCount !== 1) throw new Error("expected exactly one Radu in the seeded world");
  } finally {
    await c.end();
  }
}
