import { defineConfig, devices } from "@playwright/test";
import base from "./playwright.config";

/**
 * The PROOF run (plan T16): the three blueprint scenarios as continuous stories. Same server, same flags and same browser as the
 * regular suite (it reuses that config's settings), but a different folder and NO global reseed: `npm run proof` resets the demo
 * world itself before every pass, so each scenario starts from exactly what the demo starts from. retries stay 0: a scenario that
 * needs a second try is a failure.
 */
export default defineConfig({
  ...base,
  testDir: "./tests/proof",
  globalSetup: undefined,
  projects: [{ name: "proof", use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 800 } } }],
  reporter: [["list"]],
  retries: 0,
  workers: 1,
  timeout: 120_000,
});
