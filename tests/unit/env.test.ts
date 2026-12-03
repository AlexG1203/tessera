import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const BASE = {
  APP_ENV: "local",
  NEXT_PUBLIC_SITE_URL: "http://localhost:3000",
  ALLOWED_ORIGINS: "http://localhost:3000",
  NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321",
  NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon",
  SUPABASE_SERVICE_ROLE_KEY: "service",
} as Record<string, string>;

async function load(overrides: Record<string, string | undefined> = {}) {
  vi.resetModules();
  const saved = { ...process.env };
  for (const k of Object.keys(process.env)) delete process.env[k];
  Object.assign(process.env, BASE, overrides);
  for (const [k, v] of Object.entries(overrides)) if (v === undefined) delete process.env[k];
  try {
    const mod = await import("@/lib/config/env");
    return { mod, env: mod.getEnv() };
  } finally {
    for (const k of Object.keys(process.env)) delete process.env[k];
    Object.assign(process.env, saved);
  }
}

describe("env validation", () => {
  let saved: NodeJS.ProcessEnv;
  beforeEach(() => {
    saved = { ...process.env };
  });
  afterEach(() => {
    for (const k of Object.keys(process.env)) delete process.env[k];
    Object.assign(process.env, saved);
  });

  it("accepts a minimal local configuration with sane defaults", async () => {
    const { env } = await load();
    expect(env.PAYMENT_PROVIDER).toBe("mock");
    expect(env.ASK_MODE).toBe("rules");
    expect(env.HOLD_SECONDS_CHECKOUT).toBe(600);
    expect(env.HOLD_SECONDS_CREW).toBe(900);
    expect(env.QR_TOKEN_TTL_SECONDS).toBe(60);
    expect(env.DEMO_DOOR_ALWAYS_OPEN).toBe(false);
  });

  it("allows MOCK_DELAY_MS=0 (tests rely on it)", async () => {
    const { env } = await load({ MOCK_DELAY_MS: "0" });
    expect(env.MOCK_DELAY_MS).toBe(0);
  });

  it("lists every missing required variable at once", async () => {
    await expect(load({ SUPABASE_SERVICE_ROLE_KEY: undefined, NEXT_PUBLIC_SUPABASE_ANON_KEY: undefined })).rejects.toThrow(
      /SUPABASE_SERVICE_ROLE_KEY[\s\S]*NEXT_PUBLIC_SUPABASE_ANON_KEY|NEXT_PUBLIC_SUPABASE_ANON_KEY[\s\S]*SUPABASE_SERVICE_ROLE_KEY/,
    );
  });

  it("requires Stripe keys only when the Stripe provider is selected", async () => {
    await expect(load({ PAYMENT_PROVIDER: "stripe" })).rejects.toThrow(/STRIPE_SECRET_KEY/);
    const ok = await load({
      PAYMENT_PROVIDER: "stripe",
      STRIPE_SECRET_KEY: "sk_test_x",
      STRIPE_WEBHOOK_SECRET: "whsec_x",
      NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: "pk_test_x",
    });
    expect(ok.env.PAYMENT_PROVIDER).toBe("stripe");
  });

  it("requires an Anthropic key only in model mode", async () => {
    await expect(load({ ASK_MODE: "model" })).rejects.toThrow(/ANTHROPIC_API_KEY/);
    expect((await load({ ASK_MODE: "model", ANTHROPIC_API_KEY: "k" })).env.ASK_MODE).toBe("model");
  });

  describe("production guard rails", () => {
    const prod = {
      APP_ENV: "production",
      PAYMENT_PROVIDER: "stripe",
      STRIPE_SECRET_KEY: "sk_live_x",
      STRIPE_WEBHOOK_SECRET: "whsec_x",
      NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: "pk_live_x",
      CRON_SECRET: "x".repeat(32),
    };
    it("accepts a clean production config", async () => {
      expect((await load(prod)).env.APP_ENV).toBe("production");
    });
    it("rejects mock payments", async () => {
      await expect(load({ ...prod, PAYMENT_PROVIDER: "mock" })).rejects.toThrow(/mock payments are forbidden/);
    });
    it("rejects the demo hold override", async () => {
      await expect(load({ ...prod, DEMO_HOLD_SECONDS: "90" })).rejects.toThrow(/DEMO_HOLD_SECONDS/);
    });
    it("rejects a disabled door window", async () => {
      await expect(load({ ...prod, DEMO_DOOR_ALWAYS_OPEN: "true" })).rejects.toThrow(/DEMO_DOOR_ALWAYS_OPEN/);
    });
    it("rejects a short cron secret", async () => {
      await expect(load({ ...prod, CRON_SECRET: "short" })).rejects.toThrow(/CRON_SECRET/);
    });
  });

  it("crewHoldSeconds: demo override wins, otherwise the normal crew hold (decision R-05)", async () => {
    const a = await load({ DEMO_HOLD_SECONDS: "120" });
    expect(a.mod.crewHoldSeconds(a.env)).toBe(120);
    expect(a.env.HOLD_SECONDS_CHECKOUT).toBe(600); // single-buyer hold is NOT shortened
    const b = await load();
    expect(b.mod.crewHoldSeconds(b.env)).toBe(900);
  });
});

describe("login rate limit setting", () => {
  it("defaults to 10 per minute and may be raised outside production", async () => {
    expect((await load()).env.LOGIN_RATE_LIMIT_PER_MINUTE).toBe(10);
    expect((await load({ LOGIN_RATE_LIMIT_PER_MINUTE: "1000" })).env.LOGIN_RATE_LIMIT_PER_MINUTE).toBe(1000);
  });
  it("production may not exceed 20 (a test-only relaxation cannot reach production)", async () => {
    const prod = { APP_ENV: "production", PAYMENT_PROVIDER: "stripe", STRIPE_SECRET_KEY: "sk_live_x", STRIPE_WEBHOOK_SECRET: "whsec_x", NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: "pk_live_x", CRON_SECRET: "x".repeat(32) };
    expect((await load({ ...prod, LOGIN_RATE_LIMIT_PER_MINUTE: "20" })).env.LOGIN_RATE_LIMIT_PER_MINUTE).toBe(20);
    await expect(load({ ...prod, LOGIN_RATE_LIMIT_PER_MINUTE: "1000" })).rejects.toThrow(/LOGIN_RATE_LIMIT_PER_MINUTE/);
  });
});

describe("feature flags (should-have features)", () => {
  const FLAGS = ["FEATURE_PROMO", "FEATURE_ORG_PAGE", "FEATURE_DUPLICATE", "FEATURE_REFERRAL", "FEATURE_ANALYTICS", "FEATURE_MAP", "FEATURE_CANCEL_EVENT"] as const;
  it("every flag is OFF unless it is set to exactly \"true\"", async () => {
    const { env } = await load();
    for (const f of FLAGS) expect(env[f], f).toBe(false);
    expect((await load({ FEATURE_DUPLICATE: "true" })).env.FEATURE_DUPLICATE).toBe(true);
  });
  it("a loose value such as 1, yes or TRUE is refused instead of silently switching a feature on", async () => {
    for (const v of ["1", "yes", "TRUE"]) await expect(load({ FEATURE_DUPLICATE: v }), v).rejects.toThrow(/FEATURE_DUPLICATE/);
  });
});

describe("ask rate limit setting", () => {
  const prod = { APP_ENV: "production", PAYMENT_PROVIDER: "stripe", STRIPE_SECRET_KEY: "sk_live_x", STRIPE_WEBHOOK_SECRET: "whsec_x", NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: "pk_live_x", CRON_SECRET: "x".repeat(32) };
  it("defaults to 10 a minute and may be raised outside production (the browser suite asks far more often than that)", async () => {
    expect((await load()).env.ASK_RATE_LIMIT_PER_MINUTE).toBe(10);
    expect((await load({ ASK_RATE_LIMIT_PER_MINUTE: "1000" })).env.ASK_RATE_LIMIT_PER_MINUTE).toBe(1000);
  });
  it("production may not exceed 20, because a public endpoint with a language model behind it costs money per call", async () => {
    expect((await load({ ...prod, ASK_RATE_LIMIT_PER_MINUTE: "20" })).env.ASK_RATE_LIMIT_PER_MINUTE).toBe(20);
    await expect(load({ ...prod, ASK_RATE_LIMIT_PER_MINUTE: "1000" })).rejects.toThrow(/ASK_RATE_LIMIT_PER_MINUTE/);
  });
});
