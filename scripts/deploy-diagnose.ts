/**
 * `npm run deploy:diagnose`: asks the ONLINE Supabase project the exact questions the live site asks, using the keys in .env.vercel, and says
 * which one fails and why. Prints verdicts and Supabase's own error text (never a key, never a password). Changes nothing: reads only.
 */
import { existsSync, readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

const FILE = process.env.DIAGNOSE_FILE ?? ".env.vercel";
if (!existsSync(FILE)) { console.error(`${FILE} does not exist. Run: npm run deploy:prepare`); process.exit(1); }

const env: Record<string, string> = {};
for (const raw of readFileSync(FILE, "utf8").split(/\r?\n/)) {
  const line = raw.trim();
  if (!line || line.startsWith("#")) continue;
  const eq = line.indexOf("=");
  if (eq < 1) continue;
  let v = line.slice(eq + 1).trim();
  if ((v.startsWith("'") && v.endsWith("'")) || (v.startsWith('"') && v.endsWith('"'))) v = v.slice(1, -1);
  env[line.slice(0, eq).trim()] = v;
}

const url = env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const anon = env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";
const service = env.SUPABASE_SERVICE_ROLE_KEY ?? "";
const kind = (k: string) => (k.startsWith("sb_publishable_") ? "new publishable (sb_publishable_…)" : k.startsWith("sb_secret_") ? "new secret (sb_secret_…)" : k.startsWith("eyJ") ? "legacy JWT (eyJ…)" : k ? "UNRECOGNISED format" : "EMPTY");
const lengthNote = (k: string) => (k !== k.trim() ? " (has spaces at the ends!)" : /\s/.test(k) ? " (contains a space or line break inside!)" : "");

console.log("What is in .env.vercel (the file; what is in Vercel itself must match it):");
console.log(`  URL       : ${/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(url) ? "looks right" : "DOES NOT look like https://xxxx.supabase.co"}`);
console.log(`  anon key  : ${kind(anon)}${lengthNote(anon)}`);
console.log(`  service key: ${kind(service)}${lengthNote(service)}`);
if (anon && anon === service) console.log("  !!! the two keys are THE SAME value: the secret key was pasted into both places (or the public one into both).");

let bad = 0;
const check = async (name: string, fn: () => Promise<{ error: { code?: string; message?: string } | null }>) => {
  try {
    const { error } = await fn();
    if (error) { bad++; console.log(`  FAIL  ${name}: ${error.code ?? ""} ${(error.message ?? "").slice(0, 200)}`); }
    else console.log(`  ok    ${name}`);
  } catch (e) { bad++; console.log(`  FAIL  ${name}: ${(e as Error).message.slice(0, 200)}`); }
};
const opts = { auth: { persistSession: false, autoRefreshToken: false } };

(async () => {
  console.log("\nWhat the live site does:");
  const pub = createClient(url, anon, opts);
  const adm = createClient(url, service, opts);
  await check("public key reads events (this is what the home page does)", async () => await pub.from("events").select("id").limit(1));
  await check("secret key reads organization_members (this is what sign-in does right after the password)", async () => await adm.from("organization_members").select("organization_id, role").limit(1));
  await check("secret key reads event_staff", async () => await adm.from("event_staff").select("event_id, role").limit(1));
  await check("secret key can call the database functions", async () => await adm.rpc("expire_holds", { p_limit: 1 }));
  await check("sign-in works for a demo account (password check only)", async () => {
    const r = await createClient(url, anon, opts).auth.signInWithPassword({ email: "maya@demo.tessera.test", password: env.SEED_DEMO_PASSWORD ?? "Demo!2026" });
    return { error: r.error ? { code: String(r.error.status ?? ""), message: r.error.message } : null };
  });
  console.log(bad === 0 ? "\nEvery question the site asks is answered. If sign-in still fails online, the values in VERCEL differ from this file: re-import it and Redeploy." : `\n${bad} question(s) failed: the line above says which key or table. Fix that one and Redeploy.`);
  process.exit(bad === 0 ? 0 : 1);
})();
