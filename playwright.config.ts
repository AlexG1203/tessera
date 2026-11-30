import { randomBytes } from "node:crypto";
import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end tests run against a PRODUCTION build (`next build` + `next start`), the same code path as deployment,
 * with mock payments, rules-mode Ask and the demo flags the scenarios rely on (blueprint section 12).
 * One worker, no retries: a flaky proof is a bug, not noise.
 */
const PORT = Number(process.env.E2E_PORT) || 3200; // overridable, so a server left over from an interrupted run never blocks a new one
// A webhook secret for THIS run only, shared by the server and the specs through the environment. It is random each run, belongs to no
// real account, and is never written to a file.
process.env.E2E_STRIPE_WEBHOOK_SECRET ??= `whsec_${randomBytes(24).toString("hex")}`;
export default defineConfig({
  testDir: "./tests/e2e",
  globalSetup: "./tests/e2e/global-setup.ts",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [["list"]],
  use: { baseURL: `http://localhost:${PORT}`, trace: "retain-on-failure", screenshot: "only-on-failure" },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 800 } } },
    { name: "mobile", use: { ...devices["Pixel 7"], viewport: { width: 390, height: 844 } }, testMatch: /.*\.mobile\.spec\.ts/ },
  ],
  webServer: {
    command: `npx next start -p ${PORT}`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      NEXT_PUBLIC_SITE_URL: `http://localhost:${PORT}`,
      ALLOWED_ORIGINS: `http://localhost:${PORT}`,
      LOGIN_RATE_LIMIT_PER_MINUTE: "1000", // the suite signs in far more than 10 times a minute from one IP
      // The demo events are dated days ahead, so the door's real entry window is closed. This flag skips ONLY the time window
      // (never the ticket checks) and the door shows a visible "Demo: entry window check disabled" chip; env.ts forbids it in production.
      DEMO_DOOR_ALWAYS_OPEN: "true",
      FEATURE_DUPLICATE: "true",
      FEATURE_ORG_PAGE: "true",
      FEATURE_PROMO: "true",
      FEATURE_REFERRAL: "true",
      FEATURE_ANALYTICS: "true",
      FEATURE_MAP: "true",
      FEATURE_CANCEL_EVENT: "true",
      // Crew Plans hold seats for 25 seconds here, so a test can watch a plan expire. The checkout hold is unaffected; env.ts forbids this in production.
      DEMO_HOLD_SECONDS: "25",
      // lets the webhook route verify signatures in tests; payments still use the mock provider
      STRIPE_WEBHOOK_SECRET: process.env.E2E_STRIPE_WEBHOOK_SECRET!,
    },
  },
});
