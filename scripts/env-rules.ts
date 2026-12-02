/**
 * Environment checks shared by `npm run check:env` (is this machine ready to run) and `npm run predeploy`
 * (is this environment safe to put on the internet). Pure functions: they read a plain object and return findings.
 * A finding NEVER contains a secret value, only the variable name and what is wrong with it.
 */
export type Level = "error" | "warn";
export type Finding = { level: Level; name: string; message: string };

type Env = Record<string, string | undefined>;
const blank = (v: string | undefined) => v === undefined || v.trim() === "";
const isUrl = (v: string) => { try { new URL(v); return true; } catch { return false; } };
const isLocalHost = (v: string) => { try { const h = new URL(v).hostname; return h === "localhost" || h === "127.0.0.1" || h === "::1" || h === "[::1]"; } catch { return false; } };

/** Variables the app cannot start without. */
const REQUIRED = ["NEXT_PUBLIC_SITE_URL", "ALLOWED_ORIGINS", "NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY", "QR_SIGNING_PRIVATE_KEY_B64", "QR_PUBLIC_KEYS_JSON"] as const;

/**
 * `production`: a real launch. `demo`: a PUBLIC DEMO (a link anyone can open): simulated payments and demo accounts are the point, so they are allowed,
 * but everything that protects a site on the internet still applies. A demo is not a back door: it keeps https, a real database, a long cron secret and
 * the ban on the seed password in the environment, and it adds one rule of its own (it must say it is a demo).
 */
export function checkEnv(env: Env, opts: { production: boolean; demo?: boolean }): Finding[] {
  const out: Finding[] = [];
  const add = (level: Level, name: string, message: string) => out.push({ level, name, message });

  for (const n of REQUIRED) if (blank(env[n])) add("error", n, "is not set");
  for (const n of ["NEXT_PUBLIC_SITE_URL", "NEXT_PUBLIC_SUPABASE_URL"]) if (!blank(env[n]) && !isUrl(env[n]!)) add("error", n, "is not a valid URL");

  const provider = env.PAYMENT_PROVIDER ?? "mock";
  if (!["mock", "stripe"].includes(provider)) add("error", "PAYMENT_PROVIDER", 'must be "mock" or "stripe"');
  if (provider === "stripe") for (const n of ["STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET", "NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY"]) if (blank(env[n])) add("error", n, 'is required when PAYMENT_PROVIDER="stripe"');
  if (provider === "stripe" && !blank(env.STRIPE_SECRET_KEY) && !/^(sk|rk)_/.test(env.STRIPE_SECRET_KEY!)) add("error", "STRIPE_SECRET_KEY", "does not look like a Stripe secret key");

  const ask = env.ASK_MODE ?? "rules";
  if (!["model", "rules"].includes(ask)) add("error", "ASK_MODE", 'must be "model" or "rules"');
  if (ask === "model" && blank(env.ANTHROPIC_API_KEY)) add("error", "ANTHROPIC_API_KEY", 'is required when ASK_MODE="model"');

  if (!blank(env.QR_PUBLIC_KEYS_JSON)) {
    try {
      const j = JSON.parse(env.QR_PUBLIC_KEYS_JSON!);
      const kids = Array.isArray(j) ? j.map((k) => (k && typeof k === "object" ? (k as { kid?: unknown }).kid : undefined)) : [];
      if (!Array.isArray(j) || j.length === 0 || kids.some((k) => typeof k !== "string")) add("error", "QR_PUBLIC_KEYS_JSON", "must be a non-empty JSON array of { kid, spki_b64, not_after }");
      else if (!blank(env.QR_SIGNING_KID) && !kids.includes(env.QR_SIGNING_KID)) add("error", "QR_SIGNING_KID", "has no matching kid in QR_PUBLIC_KEYS_JSON");
    } catch { add("error", "QR_PUBLIC_KEYS_JSON", "is not valid JSON"); }
  }

  if (!opts.production && !opts.demo) return out;
  const demo = Boolean(opts.demo);

  // ---- production only: nothing simulated may run, and the basics must be safe ----
  if (demo) {
    // the one thing a demo MUST do: say so. APP_ENV=demo is what shows the "Prototype, fictional data" banner and turns the mock payments on.
    if ((env.APP_ENV ?? "local") !== "demo") add("error", "APP_ENV", 'must be "demo" for a public demo (it shows the fictional-data banner and enables simulated payments)');
    if (provider !== "mock") add("warn", "PAYMENT_PROVIDER", "is not mock: a demo normally uses simulated payments so no card is ever charged");
  } else {
    if ((env.APP_ENV ?? "local") !== "production") add("error", "APP_ENV", 'must be "production" for a production deploy');
    if (provider === "mock") add("error", "PAYMENT_PROVIDER", "mock payments are forbidden in production");
    if (!blank(env.DEMO_HOLD_SECONDS)) add("error", "DEMO_HOLD_SECONDS", "is forbidden in production");
    if (env.DEMO_DOOR_ALWAYS_OPEN === "true") add("error", "DEMO_DOOR_ALWAYS_OPEN", "is forbidden in production");
  }
  // a login form on the internet is rate limited in both modes
  if (Number(env.LOGIN_RATE_LIMIT_PER_MINUTE ?? 10) > 20) add("error", "LOGIN_RATE_LIMIT_PER_MINUTE", "may not exceed 20 on a public site");
  if (blank(env.CRON_SECRET) || env.CRON_SECRET!.length < 32) add("error", "CRON_SECRET", "must be at least 32 characters");
  if (!blank(env.SEED_DEMO_PASSWORD)) add("error", "SEED_DEMO_PASSWORD", "must not be set where real people sign in (seed scripts are for local and demo databases only)");
  if (!blank(env.SUPABASE_DB_URL)) add("warn", "SUPABASE_DB_URL", "is only needed by tests and seed scripts; remove it from the hosting environment");
  if (!blank(env.NEXT_PUBLIC_SITE_URL) && isUrl(env.NEXT_PUBLIC_SITE_URL!)) {
    if (!env.NEXT_PUBLIC_SITE_URL!.startsWith("https://")) add("error", "NEXT_PUBLIC_SITE_URL", "must be https in production");
    if (isLocalHost(env.NEXT_PUBLIC_SITE_URL!)) add("error", "NEXT_PUBLIC_SITE_URL", "must not point at localhost");
  }
  if (!blank(env.NEXT_PUBLIC_SUPABASE_URL) && isUrl(env.NEXT_PUBLIC_SUPABASE_URL!) && isLocalHost(env.NEXT_PUBLIC_SUPABASE_URL!)) add("error", "NEXT_PUBLIC_SUPABASE_URL", "points at a local database");
  if (!blank(env.ALLOWED_ORIGINS) && /localhost|127\.0\.0\.1/.test(env.ALLOWED_ORIGINS!)) add("warn", "ALLOWED_ORIGINS", "still lists localhost");
  if (!blank(env.STRIPE_SECRET_KEY) && env.STRIPE_SECRET_KEY!.startsWith("sk_test_")) add("warn", "STRIPE_SECRET_KEY", "is a test-mode key (fine for a demo, not for real sales)");
  if (ask === "rules" && !demo) add("warn", "ASK_MODE", "is rules: Ask works, but without the language model");
  if (!blank(env.SUPABASE_SERVICE_ROLE_KEY) && env.SUPABASE_SERVICE_ROLE_KEY === env.NEXT_PUBLIC_SUPABASE_ANON_KEY) add("error", "SUPABASE_SERVICE_ROLE_KEY", "equals the anon key");
  return out;
}

/** Everything a person needs on one screen. Values are never printed. */
export function formatFindings(findings: Finding[]): string {
  if (findings.length === 0) return "No problems found.";
  return findings.map((f) => `${f.level === "error" ? "ERROR" : "warn "}  ${f.name} ${f.message}`).join("\n");
}
