// Scans what ships to BROWSERS (.next/static and the prerendered HTML) for anything that must stay on the server.
// Usage: npm run check:bundle        (after `npm run build`; exits 1 and names the file if anything is found)
// It looks for two things: fixed markers of secret-bearing code, and the ACTUAL secret values currently set in the environment.
import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { join, relative } from "node:path";

/** Strings that only appear when server-only code or a secret has leaked into client code. */
export const MARKERS: Array<[string, RegExp]> = [
  ["a Supabase service-role key variable", /SUPABASE_SERVICE_ROLE_KEY/],
  ["a Stripe live secret key", /sk_live_[A-Za-z0-9]{10,}/],
  ["a Stripe test secret key", /sk_test_[A-Za-z0-9]{10,}/],
  ["a Stripe webhook secret", /whsec_[A-Za-z0-9]{16,}/],
  ["the QR signing key variable", /QR_SIGNING_PRIVATE_KEY/],
  ["the Anthropic key variable", /ANTHROPIC_API_KEY/],
  ["the cron secret variable", /CRON_SECRET/],
  ["a PKCS8 private key", /-----BEGIN (?:EC |RSA |ENCRYPTED )?PRIVATE KEY-----/],
  ["a base64 PKCS8 Ed25519 private key", /MC4CAQAwBQYDK2VwBCIEI[A-Za-z0-9+/=]{20,}/],
  ["an Anthropic API key", /sk-ant-[A-Za-z0-9_-]{20,}/],
];

/** Environment variables whose VALUE must never appear in shipped files. Short or empty values are skipped (they would match anything). */
export const SECRET_ENV = ["SUPABASE_SERVICE_ROLE_KEY", "STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET", "ANTHROPIC_API_KEY", "CRON_SECRET", "QR_SIGNING_PRIVATE_KEY_B64"] as const;

export interface Finding { file: string; what: string }

export function scanText(file: string, text: string, env: Record<string, string | undefined> = process.env): Finding[] {
  const out: Finding[] = [];
  for (const [what, re] of MARKERS) if (re.test(text)) out.push({ file, what });
  for (const name of SECRET_ENV) {
    const v = env[name]?.trim();
    if (v && v.length >= 16 && text.includes(v)) out.push({ file, what: `the value of ${name}` });
  }
  return out;
}

function* walk(dir: string): Generator<string> {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* walk(p);
    // .rsc and .segment.rsc are the serialised server-component payloads sent to the browser: a likely path for a leak
    else if (/\.(js|mjs|css|html|json|txt|map|rsc|segment)$/.test(e.name) && statSync(p).size < 20_000_000) yield p;
  }
}

export function scanDirectory(root: string, env: Record<string, string | undefined> = process.env): { scanned: number; findings: Finding[] } {
  const findings: Finding[] = [];
  let scanned = 0;
  for (const dir of [join(root, ".next", "static"), join(root, ".next", "server", "app")]) {
    if (!existsSync(dir)) continue;
    for (const f of walk(dir)) {
      // The server's own bundles legitimately mention server variables; only files a BROWSER can fetch are scanned here:
      // everything under static/, and the prerendered HTML and RSC payloads (which are sent to browsers as-is).
      if (dir.includes(join(".next", "server")) && !/\.(html|rsc)$/.test(f)) continue;
      scanned++;
      findings.push(...scanText(relative(root, f), readFileSync(f, "utf8"), env));
    }
  }
  return { scanned, findings };
}

function main() {
  const { scanned, findings } = scanDirectory(process.cwd());
  if (scanned === 0) { console.error("Nothing to scan: run `npm run build` first."); process.exit(2); }
  if (findings.length) {
    console.error(`FAILED: ${findings.length} secret-bearing item(s) in what ships to browsers (${scanned} files scanned):`);
    for (const f of findings) console.error(`  ${f.file}: ${f.what}`);
    process.exit(1);
  }
  console.log(`OK: ${scanned} browser-facing files scanned, no server-only marker and no secret value found.`);
}

if (process.argv[1] && /check-bundle\.ts$/.test(process.argv[1].replace(/\\/g, "/"))) main();
