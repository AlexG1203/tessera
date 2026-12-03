import "server-only";
import { z } from "zod";

/**
 * Single, validated view of server environment variables.
 * Fails fast with the full list of problems. Never import this from client code.
 */

const bool = z
  .enum(["true", "false"])
  .default("false")
  .transform((v) => v === "true");

const optionalInt = z
  .string()
  .optional()
  .transform((v) => (v === undefined || v.trim() === "" ? undefined : Number(v)))
  .pipe(z.number().int().positive().optional());

const posInt = (def: number) =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined || v.trim() === "" ? def : Number(v)))
    .pipe(z.number().int().positive());

/** Non-negative integer (0 allowed), used for delays that tests set to 0. */
const nonNegInt = (def: number) =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined || v.trim() === "" ? def : Number(v)))
    .pipe(z.number().int().min(0));

const blank = (s: string | undefined) => s === undefined || s.trim() === "";

const schema = z
  .object({
    APP_ENV: z.enum(["local", "demo", "production"]).default("local"),
    NEXT_PUBLIC_SITE_URL: z.string().url(),
    ALLOWED_ORIGINS: z.string().min(1),
    LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),

    NEXT_PUBLIC_SUPABASE_URL: z.string().url(),
    NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().min(1),
    SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),

    PAYMENT_PROVIDER: z.enum(["mock", "stripe"]).default("mock"),
    NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: z.string().optional(),
    STRIPE_SECRET_KEY: z.string().optional(),
    STRIPE_WEBHOOK_SECRET: z.string().optional(),
    MOCK_DELAY_MS: nonNegInt(1200),

    ASK_MODE: z.enum(["model", "rules"]).default("rules"),
    ANTHROPIC_API_KEY: z.string().optional(),
    ANTHROPIC_MODEL: z.string().default("claude-opus-5-5"),
    ASK_TIMEOUT_MS: posInt(3000),

    QR_SIGNING_KID: z.string().min(1).default("k1"),
    QR_SIGNING_PRIVATE_KEY_B64: z.string().optional(),
    QR_PUBLIC_KEYS_JSON: z.string().optional(),
    QR_TOKEN_TTL_SECONDS: posInt(60),
    QR_REFRESH_SECONDS: posInt(45),

    HOLD_SECONDS_CHECKOUT: posInt(600),
    HOLD_SECONDS_CREW: posInt(900),
    CREW_EXTEND_SECONDS: posInt(600),
    PAYMENT_PROTECT_SECONDS: posInt(600),
    DEMO_HOLD_SECONDS: optionalInt,

    DEMO_DOOR_ALWAYS_OPEN: bool,
    DOOR_ENTRY_WINDOW_BEFORE_MINUTES: posInt(120),

    CRON_SECRET: z.string().optional(),
    REFUND_MAX_ATTEMPTS: posInt(10),
    /** Sign-in/registration attempts per IP per minute. Tests raise it; production must keep the default (see guard below). */
    LOGIN_RATE_LIMIT_PER_MINUTE: posInt(10),
    /** Ask requests per visitor per minute. Public and, with a language model behind it, it costs money per call; tests raise it, production is capped (guard below). */
    ASK_RATE_LIMIT_PER_MINUTE: posInt(10),

    FEATURE_PROMO: bool,
    FEATURE_ORG_PAGE: bool,
    FEATURE_DUPLICATE: bool,
    FEATURE_REFERRAL: bool,
    FEATURE_ANALYTICS: bool,
    FEATURE_MAP: bool,
    FEATURE_CANCEL_EVENT: bool,
  })
  .superRefine((e, ctx) => {
    const add = (path: string, message: string) =>
      ctx.addIssue({ code: "custom", path: [path], message });

    if (e.PAYMENT_PROVIDER === "stripe") {
      if (blank(e.STRIPE_SECRET_KEY)) add("STRIPE_SECRET_KEY", "required when PAYMENT_PROVIDER=stripe");
      if (blank(e.STRIPE_WEBHOOK_SECRET))
        add("STRIPE_WEBHOOK_SECRET", "required when PAYMENT_PROVIDER=stripe");
      if (blank(e.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY))
        add("NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY", "required when PAYMENT_PROVIDER=stripe");
    }
    if (e.ASK_MODE === "model" && blank(e.ANTHROPIC_API_KEY))
      add("ANTHROPIC_API_KEY", "required when ASK_MODE=model");

    // Hard production guard rails: nothing simulated may run in production.
    if (e.APP_ENV === "production") {
      if (e.PAYMENT_PROVIDER === "mock") add("PAYMENT_PROVIDER", "mock payments are forbidden in production");
      if (e.DEMO_HOLD_SECONDS !== undefined) add("DEMO_HOLD_SECONDS", "forbidden in production");
      if (e.DEMO_DOOR_ALWAYS_OPEN) add("DEMO_DOOR_ALWAYS_OPEN", "forbidden in production");
      if (e.LOGIN_RATE_LIMIT_PER_MINUTE > 20) add("LOGIN_RATE_LIMIT_PER_MINUTE", "may not exceed 20 in production");
      if (e.ASK_RATE_LIMIT_PER_MINUTE > 20) add("ASK_RATE_LIMIT_PER_MINUTE", "may not exceed 20 in production");
      if (blank(e.CRON_SECRET) || (e.CRON_SECRET ?? "").length < 32)
        add("CRON_SECRET", "must be at least 32 characters in production");
    }
  });

export type Env = z.infer<typeof schema>;

function load(): Env {
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  - ${i.path.join(".")}: ${i.message}`);
    throw new Error(`Invalid environment configuration:\n${lines.join("\n")}`);
  }
  return parsed.data;
}

let cached: Env | undefined;

/** Lazily parsed so that `next build` can run without secrets; first use validates. */
export function getEnv(): Env {
  cached ??= load();
  return cached;
}

/** Crew Plan hold length: the demo override wins over the normal duration (decision R-05). */
export function crewHoldSeconds(env: Env = getEnv()): number {
  return env.DEMO_HOLD_SECONDS ?? env.HOLD_SECONDS_CREW;
}
