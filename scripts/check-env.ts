import { checkEnv, formatFindings } from "./env-rules";

/** `npm run check:env`: is this machine configured to run Tessera? Prints names and problems only, never values. */
const findings = checkEnv(process.env, { production: false });
console.log(formatFindings(findings));
const errors = findings.filter((f) => f.level === "error").length;
if (errors > 0) {
  console.error(`\n${errors} problem${errors === 1 ? "" : "s"}. Copy .env.example to .env.local and fill the missing values (npm run keys:generate makes the signing keys).`);
  process.exit(1);
}
console.log("Environment is ready.");
