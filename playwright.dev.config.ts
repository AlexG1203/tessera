import { defineConfig, devices } from "@playwright/test";

/**
 * `npm run test:dev-errors`: the same app, but as a DEV server (the mode with React's development warnings and the corner indicator), on its own
 * port and in its own build folder (`.next-devprobe`), so it never disturbs a dev server you already have running on port 3000.
 * It does NOT reseed: it uses whatever demo world is in the database, so run `npm run seed:reset` first if the data looks used up.
 */
const PORT = Number(process.env.DEV_PROBE_PORT) || 3400;
export default defineConfig({
  testDir: "./tests/e2e-dev",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  reporter: [["list"]],
  use: { baseURL: `http://localhost:${PORT}`, trace: "retain-on-failure", screenshot: "only-on-failure" },
  projects: [{ name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 800 } } }],
  webServer: {
    command: `npx next dev -p ${PORT}`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: false,
    timeout: 180_000,
    stdout: "pipe",
    stderr: "pipe",
    env: {
      NEXT_DIST_DIR: ".next-devprobe",
      NEXT_PUBLIC_SITE_URL: `http://localhost:${PORT}`,
      ALLOWED_ORIGINS: `http://localhost:${PORT}`,
      LOGIN_RATE_LIMIT_PER_MINUTE: "1000",
      ASK_RATE_LIMIT_PER_MINUTE: "1000",
      DEMO_DOOR_ALWAYS_OPEN: "true",
      FEATURE_DUPLICATE: "true",
      FEATURE_ORG_PAGE: "true",
      FEATURE_PROMO: "true",
      FEATURE_REFERRAL: "true",
      FEATURE_ANALYTICS: "true",
      FEATURE_MAP: "true",
      FEATURE_CANCEL_EVENT: "true",
      DEMO_HOLD_SECONDS: "25",
    },
  },
});
