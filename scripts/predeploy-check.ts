import { checkEnv, formatFindings } from "./env-rules";

/**
 * `npm run predeploy`: run it with the HOSTING environment's variables loaded (not .env.local), e.g.
 *   vercel env pull .env.production.local && node --env-file=.env.production.local node_modules/tsx/dist/cli.mjs scripts/predeploy-check.ts
 * It refuses anything simulated or unsafe for the internet. Prints names and problems only, never values.
 *
 * `--demo` checks a PUBLIC DEMO instead (APP_ENV=demo, simulated payments allowed): everything that protects a site on the internet still applies.
 */
const demo = process.argv.includes("--demo");
const findings = checkEnv(process.env, { production: !demo, demo });
console.log(formatFindings(findings));
const errors = findings.filter((f) => f.level === "error").length;
if (errors > 0) {
  console.error(`\nNOT READY TO DEPLOY${demo ? " (public demo)" : ""}: ${errors} blocking problem${errors === 1 ? "" : "s"}.`);
  process.exit(1);
}
console.log(`\nReady to deploy${findings.length ? ` (${findings.length} warning${findings.length === 1 ? "" : "s"} above)` : ""}.`);
