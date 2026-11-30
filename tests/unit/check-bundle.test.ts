import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { MARKERS, scanDirectory, scanText } from "../../scripts/check-bundle";

/**
 * The bundle scanner is only worth something if it demonstrably FINDS a leak. Every marker and every secret value is planted
 * in a fake build and must be reported; a clean build must report nothing.
 */
const FAKE_ENV = {
  SUPABASE_SERVICE_ROLE_KEY: "svc-role-key-value-0123456789abcdef",
  STRIPE_SECRET_KEY: "sk_test_FAKEFAKEFAKEFAKEFAKE0123",
  STRIPE_WEBHOOK_SECRET: "whsec_FAKEFAKEFAKEFAKEFAKEFAKE",
  ANTHROPIC_API_KEY: "sk-ant-FAKEFAKEFAKEFAKEFAKEFAKEFAKE",
  CRON_SECRET: "cron-secret-value-0123456789abcdef0123",
  QR_SIGNING_PRIVATE_KEY_B64: "TUM0Q0FRQXdCUVlESzJWd0JDSUVJRkFLRUZBS0VGQUtFRkFLRQ==",
};

const dirs: string[] = [];
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
function fakeBuild(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), "bundle-"));
  dirs.push(root);
  for (const [rel, text] of Object.entries(files)) {
    const p = join(root, rel);
    mkdirSync(join(p, ".."), { recursive: true });
    writeFileSync(p, text);
  }
  return root;
}

describe("scanText", () => {
  it("a clean file reports nothing", () => {
    expect(scanText("a.js", "export const x = 1; fetch('/api/orders'); // nothing secret here", FAKE_ENV)).toEqual([]);
  });
  it.each([
    ["SUPABASE_SERVICE_ROLE_KEY", "a Supabase service-role key variable"],
    ["sk_live_abcdefghijklmnop1234", "a Stripe live secret key"],
    ["sk_test_abcdefghijklmnop1234", "a Stripe test secret key"],
    ["whsec_abcdefghijklmnopqrstuvwx", "a Stripe webhook secret"],
    ["QR_SIGNING_PRIVATE_KEY", "the QR signing key variable"],
    ["ANTHROPIC_API_KEY", "the Anthropic key variable"],
    ["CRON_SECRET", "the cron secret variable"],
    ["-----BEGIN PRIVATE KEY-----", "a PKCS8 private key"],
    ["MC4CAQAwBQYDK2VwBCIEIABCDEFGHIJKLMNOPQRSTUVWX", "a base64 PKCS8 Ed25519 private key"],
    ["sk-ant-abcdefghijklmnopqrstu", "an Anthropic API key"],
  ])("finds %s", (planted, what) => {
    expect(scanText("chunk.js", `var a = "${planted}";`, {}).map((f) => f.what)).toContain(what);
  });
  it("every marker is covered by a case above (a new marker must come with a test)", () => {
    expect(MARKERS).toHaveLength(10);
  });
  it.each(Object.keys(FAKE_ENV))("finds the VALUE of %s even when no marker word is present", (name) => {
    const value = FAKE_ENV[name as keyof typeof FAKE_ENV];
    const found = scanText("chunk.js", `const innocent = "${value}";`, FAKE_ENV);
    expect(found.map((f) => f.what)).toContain(`the value of ${name}`);
  });
  it("a short or empty variable is never used as a search string (it would match everything)", () => {
    expect(scanText("a.js", "abc abc abc", { CRON_SECRET: "abc", STRIPE_SECRET_KEY: "" })).toEqual([]);
  });
});

describe("scanDirectory", () => {
  it("a clean build passes", () => {
    const root = fakeBuild({ ".next/static/chunks/a.js": "console.log('hi')", ".next/server/app/index.html": "<html></html>" });
    expect(scanDirectory(root, FAKE_ENV)).toMatchObject({ scanned: 2, findings: [] });
  });
  it("a secret in a static chunk, in prerendered HTML, in an RSC payload and in a source map is found, with the file name", () => {
    const root = fakeBuild({
      ".next/static/chunks/leak.js": `x="${FAKE_ENV.STRIPE_SECRET_KEY}"`,
      ".next/server/app/page.html": `<script>${FAKE_ENV.CRON_SECRET}</script>`,
      ".next/server/app/page.rsc": `1:"${FAKE_ENV.ANTHROPIC_API_KEY}"`,
      ".next/static/chunks/leak.js.map": "SUPABASE_SERVICE_ROLE_KEY",
      ".next/static/chunks/fine.js": "ok",
    });
    const { findings } = scanDirectory(root, FAKE_ENV);
    const files = new Set(findings.map((f) => f.file.replace(/\\/g, "/")));
    expect(files).toEqual(new Set([".next/static/chunks/leak.js", ".next/server/app/page.html", ".next/server/app/page.rsc", ".next/static/chunks/leak.js.map"]));
  });
  it("server-only bundles may mention server variables: they never reach a browser, so they are not scanned", () => {
    const root = fakeBuild({ ".next/server/chunks/ssr/server.js": "process.env.SUPABASE_SERVICE_ROLE_KEY", ".next/static/chunks/a.js": "ok" });
    expect(scanDirectory(root, FAKE_ENV).findings).toEqual([]);
  });
  it("an empty folder scans nothing, which the command line treats as an error rather than a pass", () => {
    expect(scanDirectory(fakeBuild({ "readme.txt": "x" }), FAKE_ENV).scanned).toBe(0);
  });
});
