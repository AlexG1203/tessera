import { describe, expect, it } from "vitest";
import { checkEnv, formatFindings } from "../../scripts/env-rules";

const good = {
  APP_ENV: "production",
  NEXT_PUBLIC_SITE_URL: "https://tessera.example.com",
  ALLOWED_ORIGINS: "https://tessera.example.com",
  NEXT_PUBLIC_SUPABASE_URL: "https://abc.supabase.co",
  NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon-value",
  SUPABASE_SERVICE_ROLE_KEY: "service-value",
  QR_SIGNING_KID: "k1",
  QR_SIGNING_PRIVATE_KEY_B64: "private-value",
  QR_PUBLIC_KEYS_JSON: JSON.stringify([{ kid: "k1", spki_b64: "AAAA", not_after: null }]),
  PAYMENT_PROVIDER: "stripe",
  STRIPE_SECRET_KEY: "sk_live_x",
  STRIPE_WEBHOOK_SECRET: "whsec_x",
  NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: "pk_live_x",
  ASK_MODE: "model",
  ANTHROPIC_API_KEY: "key",
  CRON_SECRET: "x".repeat(40),
};
const errors = (e: Record<string, string | undefined>, production = true) => checkEnv(e, { production }).filter((f) => f.level === "error").map((f) => f.name);

describe("environment rules", () => {
  it("a complete production environment has no errors", () => { expect(errors(good)).toEqual([]); });
  it("names every missing required variable", () => {
    expect(errors({}, false)).toEqual(expect.arrayContaining(["NEXT_PUBLIC_SITE_URL", "SUPABASE_SERVICE_ROLE_KEY", "QR_SIGNING_PRIVATE_KEY_B64"]));
  });
  it("a local setup with mock payments and rules-mode Ask is fine outside production", () => {
    expect(errors({ ...good, APP_ENV: "local", PAYMENT_PROVIDER: "mock", ASK_MODE: "rules", ANTHROPIC_API_KEY: undefined, NEXT_PUBLIC_SITE_URL: "http://localhost:3000" }, false)).toEqual([]);
  });
  it("refuses everything simulated in production", () => {
    const bad = errors({ ...good, PAYMENT_PROVIDER: "mock", DEMO_HOLD_SECONDS: "90", DEMO_DOOR_ALWAYS_OPEN: "true", SEED_DEMO_PASSWORD: "Demo!2026" });
    expect(bad).toEqual(expect.arrayContaining(["PAYMENT_PROVIDER", "DEMO_HOLD_SECONDS", "DEMO_DOOR_ALWAYS_OPEN", "SEED_DEMO_PASSWORD"]));
  });
  it("needs a long cron secret, https and a non-local site", () => {
    expect(errors({ ...good, CRON_SECRET: "short" })).toContain("CRON_SECRET");
    expect(errors({ ...good, NEXT_PUBLIC_SITE_URL: "http://tessera.example.com" })).toContain("NEXT_PUBLIC_SITE_URL");
    expect(errors({ ...good, NEXT_PUBLIC_SITE_URL: "https://localhost:3000" })).toContain("NEXT_PUBLIC_SITE_URL");
    expect(errors({ ...good, NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321" })).toContain("NEXT_PUBLIC_SUPABASE_URL");
  });
  it("stripe and model modes require their keys", () => {
    expect(errors({ ...good, STRIPE_WEBHOOK_SECRET: "" })).toContain("STRIPE_WEBHOOK_SECRET");
    expect(errors({ ...good, ANTHROPIC_API_KEY: undefined })).toContain("ANTHROPIC_API_KEY");
  });
  it("checks that the signing key id has a public key", () => {
    expect(errors({ ...good, QR_SIGNING_KID: "k9" })).toContain("QR_SIGNING_KID");
    expect(errors({ ...good, QR_PUBLIC_KEYS_JSON: "{nope" })).toContain("QR_PUBLIC_KEYS_JSON");
  });
  describe("a PUBLIC DEMO (APP_ENV=demo)", () => {
    const demoEnv = { ...good, APP_ENV: "demo", PAYMENT_PROVIDER: "mock", ASK_MODE: "rules", STRIPE_SECRET_KEY: undefined, STRIPE_WEBHOOK_SECRET: undefined, NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: undefined, ANTHROPIC_API_KEY: undefined };
    const demoErrors = (e: Record<string, string | undefined>) => checkEnv(e, { production: false, demo: true }).filter((f) => f.level === "error").map((f) => f.name);

    it("allows what a demo is for: simulated payments and rules-mode Ask", () => { expect(demoErrors(demoEnv)).toEqual([]); });
    it("must say it is a demo: APP_ENV has to be demo (that is what shows the fictional-data banner and enables the simulated payments)", () => {
      expect(demoErrors({ ...demoEnv, APP_ENV: "production" })).toContain("APP_ENV");
      expect(demoErrors({ ...demoEnv, APP_ENV: "local" })).toContain("APP_ENV");
      expect(demoErrors({ ...demoEnv, APP_ENV: undefined })).toContain("APP_ENV");
    });
    it("is NOT a back door: https, a real database, a long cron secret and no seed password still apply", () => {
      expect(demoErrors({ ...demoEnv, NEXT_PUBLIC_SITE_URL: "http://demo.example.com" })).toContain("NEXT_PUBLIC_SITE_URL");
      expect(demoErrors({ ...demoEnv, NEXT_PUBLIC_SITE_URL: "https://localhost:3000" })).toContain("NEXT_PUBLIC_SITE_URL");
      expect(demoErrors({ ...demoEnv, NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321" })).toContain("NEXT_PUBLIC_SUPABASE_URL");
      expect(demoErrors({ ...demoEnv, CRON_SECRET: "short" })).toContain("CRON_SECRET");
      expect(demoErrors({ ...demoEnv, CRON_SECRET: undefined })).toContain("CRON_SECRET");
      expect(demoErrors({ ...demoEnv, SEED_DEMO_PASSWORD: "Demo!2026" })).toContain("SEED_DEMO_PASSWORD");
      expect(demoErrors({ ...demoEnv, LOGIN_RATE_LIMIT_PER_MINUTE: "1000" })).toContain("LOGIN_RATE_LIMIT_PER_MINUTE");
    });
    it("still needs the keys the app cannot start without", () => {
      expect(demoErrors({ ...demoEnv, SUPABASE_SERVICE_ROLE_KEY: undefined })).toContain("SUPABASE_SERVICE_ROLE_KEY");
      expect(demoErrors({ ...demoEnv, QR_SIGNING_PRIVATE_KEY_B64: undefined })).toContain("QR_SIGNING_PRIVATE_KEY_B64");
    });
    it("the strict production check still refuses the very same demo environment (the demo mode did not loosen production)", () => {
      const asProduction = checkEnv(demoEnv, { production: true }).filter((f) => f.level === "error").map((f) => f.name);
      expect(asProduction).toEqual(expect.arrayContaining(["APP_ENV", "PAYMENT_PROVIDER"]));
    });
  });

  it("never prints a value", () => {
    const text = formatFindings(checkEnv({ ...good, STRIPE_SECRET_KEY: "sk_test_SUPERSECRET", CRON_SECRET: "tiny" }, { production: true }));
    expect(text).not.toContain("SUPERSECRET");
    expect(text).not.toContain("tiny");
    expect(text).toContain("STRIPE_SECRET_KEY");
  });
});
