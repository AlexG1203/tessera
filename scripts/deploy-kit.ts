/**
 * Everything needed to put the public demo online, in three commands (see docs/publicare-vercel.md):
 *   npm run deploy:prepare [site-url]   writes .env.vercel (paste into Vercel) and .env.deploy (for the database step), with FRESH keys
 *   npm run deploy:check                says which blanks are still yours to fill, and runs the predeploy rules; prints names, never values
 *   npm run deploy:db                   migrations + demo data on the online database, once .env.deploy has the connection address
 * Both files match `.env*` in .gitignore. The only things this cannot invent are the three Supabase values and the database address.
 */
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { exportPKCS8, exportSPKI, generateKeyPair } from "jose";
import { checkEnv, formatFindings } from "./env-rules";

const VERCEL_FILE = ".env.vercel";
const DEPLOY_FILE = ".env.deploy";
const BLANK = "PUNE_AICI";
const DEFAULT_SITE = "https://tessera-alexg1203.vercel.app";

/** Minimal .env reader (KEY=value, optional quotes, # comments). Values are returned, never printed. */
function readEnvFile(path: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of readFileSync(path, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq < 1) continue;
    let v = line.slice(eq + 1).trim();
    if ((v.startsWith("'") && v.endsWith("'")) || (v.startsWith('"') && v.endsWith('"'))) v = v.slice(1, -1);
    out[line.slice(0, eq).trim()] = v;
  }
  return out;
}

const isBlank = (v: string | undefined) => v === undefined || v.trim() === "" || v.includes(BLANK);

async function prepare(site: string) {
  if (!/^https:\/\/[^/\s]+$/.test(site)) fail(`The site address must look like https://name.vercel.app with no slash at the end (got: ${site}).`);
  if (existsSync(VERCEL_FILE) || existsSync(DEPLOY_FILE)) {
    fail(`${existsSync(VERCEL_FILE) ? VERCEL_FILE : DEPLOY_FILE} already exists and may hold values you filled in. Delete it first if you want fresh ones.`);
  }
  const kid = "k1";
  const { publicKey, privateKey } = await generateKeyPair("EdDSA", { crv: "Ed25519", extractable: true });
  const priv = Buffer.from(await exportPKCS8(privateKey)).toString("base64");
  const pub = JSON.stringify([{ kid, spki_b64: Buffer.from(await exportSPKI(publicKey)).toString("base64"), not_after: null }]);
  const cron = randomBytes(32).toString("hex");

  writeFileSync(
    VERCEL_FILE,
    [
      "# Paste this whole file into Vercel: Project > Settings > Environment Variables > Import .env (or paste into the first Key field). Production.",
      "# Fill ONLY the three lines that say PUNE_AICI. Everything else is ready.",
      "APP_ENV=demo",
      `NEXT_PUBLIC_SITE_URL=${site}`,
      `ALLOWED_ORIGINS=${site}`,
      "# Supabase > Project Settings > API Keys. If the new keys (sb_...) give 'Invalid JWT', use the 'Legacy anon, service_role' tab (eyJ...).",
      "NEXT_PUBLIC_SUPABASE_URL=PUNE_AICI_Project_URL",
      "NEXT_PUBLIC_SUPABASE_ANON_KEY=PUNE_AICI_cheia_publica",
      "SUPABASE_SERVICE_ROLE_KEY=PUNE_AICI_cheia_secreta",
      `QR_SIGNING_KID=${kid}`,
      `QR_SIGNING_PRIVATE_KEY_B64=${priv}`,
      `QR_PUBLIC_KEYS_JSON='${pub}'`,
      `CRON_SECRET=${cron}`,
      "PAYMENT_PROVIDER=mock",
      "ASK_MODE=rules",
      "FEATURE_MAP=true",
      "FEATURE_ANALYTICS=true",
      "FEATURE_PROMO=true",
      "FEATURE_ORG_PAGE=true",
      "FEATURE_DUPLICATE=true",
      "FEATURE_REFERRAL=true",
      "FEATURE_CANCEL_EVENT=true",
      "",
    ].join("\n"),
  );
  writeFileSync(
    DEPLOY_FILE,
    [
      "# Only used on YOUR computer, for `npm run deploy:db`. Never put these in Vercel.",
      "# Supabase > Connect > Session pooler. Replace [YOUR-PASSWORD] with the database password (letters and digits only; reset it if it has symbols).",
      `SUPABASE_DB_URL=${BLANK}_adresa_session_pooler_cu_parola`,
      "APP_ENV=demo",
      "SEED_DEMO_PASSWORD=Demo!2026",
      "",
    ].join("\n"),
  );
  console.log(`Wrote ${VERCEL_FILE} and ${DEPLOY_FILE} (fresh signing keys and CRON_SECRET; values not shown).`);
  console.log(`Still yours to fill:\n  ${VERCEL_FILE}: NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY\n  ${DEPLOY_FILE}: SUPABASE_DB_URL`);
}

function check(): boolean {
  let ok = true;
  const missing: string[] = [];
  if (!existsSync(VERCEL_FILE)) fail(`${VERCEL_FILE} does not exist. Run: npm run deploy:prepare`);
  const v = readEnvFile(VERCEL_FILE);
  for (const [k, val] of Object.entries(v)) if (isBlank(val)) missing.push(`${VERCEL_FILE}: ${k}`);
  if (existsSync(DEPLOY_FILE)) {
    const d = readEnvFile(DEPLOY_FILE);
    const url = d.SUPABASE_DB_URL;
    if (isBlank(url)) missing.push(`${DEPLOY_FILE}: SUPABASE_DB_URL`);
    else if (url!.includes("[YOUR-PASSWORD]") || url!.includes("[")) missing.push(`${DEPLOY_FILE}: SUPABASE_DB_URL still contains the [YOUR-PASSWORD] placeholder`);
    else if (!/^postgres(ql)?:\/\//.test(url!)) missing.push(`${DEPLOY_FILE}: SUPABASE_DB_URL must start with postgresql://`);
  } else missing.push(`${DEPLOY_FILE}: file missing`);

  if (missing.length) {
    ok = false;
    console.log("STILL TO FILL IN (names only):\n" + missing.map((m) => `  - ${m}`).join("\n"));
  } else {
    console.log("No blanks left.");
  }
  const url = v.NEXT_PUBLIC_SUPABASE_URL;
  if (!isBlank(url) && !/^https:\/\/[a-z0-9]+\.supabase\.co\/?$/.test(url!)) {
    ok = false;
    console.log("  - NEXT_PUBLIC_SUPABASE_URL should look like https://xxxx.supabase.co (no /rest/v1, no key).");
  }
  const findings = checkEnv({ ...Object.fromEntries(Object.entries(v).filter(([, x]) => !isBlank(x))), NODE_ENV: "production" } as NodeJS.ProcessEnv, { production: false, demo: true });
  console.log("\nDemo deploy rules:\n" + formatFindings(findings));
  if (findings.some((f) => f.level === "error")) ok = false;
  try {
    const pub = JSON.parse(v.QR_PUBLIC_KEYS_JSON ?? "");
    if (!Array.isArray(pub) || !pub[0]?.spki_b64) throw new Error("shape");
  } catch {
    ok = false;
    console.log("  - QR_PUBLIC_KEYS_JSON is not valid JSON on one line (a copy that broke it gives a 500 on /api/jwks).");
  }
  console.log(ok ? "\nREADY: paste the file into Vercel." : "\nNOT READY yet.");
  return ok;
}

function run(cmd: string, args: string[], env: NodeJS.ProcessEnv = process.env): void {
  const r = spawnSync(cmd, args, { stdio: "inherit", shell: true, env });
  if (r.status !== 0) fail(`Step failed: ${args.slice(0, 3).join(" ")} (exit ${r.status}). Nothing after it was run. Send the message above, without any password.`);
}

function db() {
  if (!existsSync(DEPLOY_FILE)) fail(`${DEPLOY_FILE} does not exist. Run: npm run deploy:prepare`);
  const d = readEnvFile(DEPLOY_FILE);
  const url = d.SUPABASE_DB_URL;
  if (isBlank(url) || url!.includes("[")) fail(`Fill SUPABASE_DB_URL in ${DEPLOY_FILE} first (the Session pooler address, with the password in place of [YOUR-PASSWORD]).`);
  if (/127\.0\.0\.1|localhost/.test(url!)) fail("That address is your LOCAL database. This step is only for the online one.");
  if (d.APP_ENV !== "demo") fail(`${DEPLOY_FILE} must say APP_ENV=demo.`);
  const quoted = `"${url}"`;
  console.log("1/3 Dry run (changes nothing): can we connect and what would be applied?");
  run("npx", ["supabase", "db", "push", "--dry-run", `--remote=${quoted}`]);
  console.log("\n2/3 Applying the migrations to the online database.");
  run("npx", ["supabase", "db", "push", "--yes", `--remote=${quoted}`]);
  console.log("\n3/3 Demo data (accounts, events, sales). About 30 seconds.");
  run("node", ["--env-file=" + DEPLOY_FILE, "node_modules/tsx/dist/cli.mjs", "scripts/seed/index.ts", "--reset"]);
  console.log("\nOnline database ready. Now redeploy in Vercel.");
}

function fail(msg: string): never {
  console.error(msg);
  process.exit(1);
}

const [cmd, arg] = process.argv.slice(2);
if (cmd === "prepare") void prepare(arg ?? DEFAULT_SITE);
else if (cmd === "check") process.exit(check() ? 0 : 1);
else if (cmd === "db") db();
else fail("Usage: tsx scripts/deploy-kit.ts prepare [site-url] | check | db");
