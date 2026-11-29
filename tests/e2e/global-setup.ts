import { runSeed } from "../../scripts/seed";

/**
 * The browser suite needs the demo world (seven identities, the catalog). The integration suite needs an EMPTY database
 * and wipes it on every run, so the two used to break each other depending on which ran last. The E2E run therefore
 * builds its own world first: reset, then seed. Local database only; runSeed() refuses production and non-demo databases.
 */
export default async function globalSetup() {
  await runSeed({ reset: true, quiet: true });
}
