// `npm run check:build-clean`: builds the app the way a hosting service does, with NO secrets and NO .env.local, and fails if the build needs any.
//
// Why this exists: the app reads its configuration lazily so that `next build` runs without secrets (they are only set on the host). Locally that is
// invisible, because .env.local is always there, so a page that reads configuration while it is being built works on a laptop and breaks the first
// deploy ("Invalid environment configuration" during the build). Nothing else in the suite can see that, so this does.
import { spawnSync } from "node:child_process";
import { existsSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const envFile = join(root, ".env.local");
const hidden = join(root, ".env.local.__hidden");
const APP_VARS = /^(NEXT_PUBLIC_|SUPABASE_|QR_|STRIPE_|ANTHROPIC_|APP_ENV$|ALLOWED_ORIGINS$|CRON_SECRET$|PAYMENT_PROVIDER$|ASK_MODE$|FEATURE_|DEMO_|HOLD_|LOGIN_|SEED_|PAYMENT_|CREW_|REFUND_|DOOR_|MOCK_|LOG_LEVEL$|APP_REFERENCE_DATE$)/;

// a leftover from an interrupted run would hide the real file forever: put it back first
if (existsSync(hidden) && !existsSync(envFile)) renameSync(hidden, envFile);

const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !APP_VARS.test(k))) as NodeJS.ProcessEnv;
const moved = existsSync(envFile);
let status = 1;
try {
  if (moved) renameSync(envFile, hidden);
  rmSync(join(root, ".next"), { recursive: true, force: true });
  console.log(`Building with no app variables (${Object.keys(process.env).length - Object.keys(env).length} removed) and .env.local ${moved ? "hidden" : "absent"}...`);
  const r = spawnSync("npm", ["run", "build"], { cwd: root, env, stdio: "inherit", shell: true });
  status = r.status ?? 1;
} finally {
  if (moved && existsSync(hidden)) renameSync(hidden, envFile);   // always restored, even when the build fails
}
console.log(status === 0 ? "\nOK: the app builds with no secrets, as it will on the host." : "\nFAILED: something reads configuration while the app is being built. Read the error above: it names the page or route.");
process.exit(status);
