import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import jsQR from "jsqr";
import { Client } from "pg";
import { PNG } from "pngjs";

/** F5: the wallet and the Living Ticket, in a real browser. */
const PASSWORD = "Demo!2026";

async function login(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await Promise.all([
    page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.startsWith("/login")),
    page.getByRole("button", { name: "Sign in" }).click(),
  ]);
}

/** Ticket codes are random per seed run, so a test reads the real one from the database instead of hard-coding it. */
async function codeOf(email: string): Promise<string> {
  const c = new Client({ connectionString: process.env.SUPABASE_DB_URL });
  await c.connect();
  try {
    const r = await c.query("select t.code from tickets t join profiles p on p.id = t.owner_id where p.email = $1 order by t.issued_at limit 1", [email]);
    if (!r.rows[0]) throw new Error("no ticket for " + email);
    return r.rows[0].code as string;
  } finally { await c.end(); }
}

/** Open the first ticket in the wallet and wait for its QR. */
async function openFirstTicket(page: Page) {
  await page.goto("/account/tickets");
  await page.getByRole("link", { name: "Nocturne: Warehouse 07" }).first().click();
  await expect(page).toHaveURL(/\/account\/tickets\/[0-9a-f-]{36}/);
}

/** Read the QR the way a scanner does: from pixels. */
async function decodeQr(page: Page): Promise<string> {
  const qr = page.getByRole("img", { name: /Entry QR code/ });
  await expect(qr).toBeVisible();
  const png = PNG.sync.read(await qr.screenshot());
  const hit = jsQR(new Uint8ClampedArray(png.data), png.width, png.height);
  expect(hit, "the QR on screen could not be decoded from its pixels").not.toBeNull();
  return hit!.data;
}

test.describe("Wallet list", () => {
  test("a signed-out visitor is sent to sign in and brought back", async ({ page }) => {
    await page.goto("/account/tickets");
    await expect(page).toHaveURL(/\/login\?next=%2Faccount%2Ftickets/);
  });

  test("Maya sees her one upcoming Nocturne ticket with its code", async ({ page }) => {
    await login(page, "maya@demo.tessera.test");
    await page.goto("/account/tickets");
    await expect(page.getByRole("heading", { level: 1, name: "My tickets" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Upcoming" })).toContainText("Nocturne: Warehouse 07");
    await expect(page.getByText(await codeOf("maya@demo.tessera.test"))).toBeVisible();
  });

  test("a buyer with nothing sees an invitation, not an empty box", async ({ page }) => {
    await login(page, "dani@nocturne.demo.test");
    await page.goto("/account/tickets");
    await expect(page.getByText("You have no tickets yet.")).toBeVisible();
    await expect(page.getByRole("link", { name: "Find an event" })).toBeVisible();
  });
});

test.describe("Living Ticket", () => {
  test("the QR on screen is decodable and carries a token signed by the PUBLISHED key", async ({ page }) => {
    await login(page, "maya@demo.tessera.test");
    await openFirstTicket(page);
    const token = await decodeQr(page);

    // the public key set anyone can fetch (also at the well-known address)
    const jwks = await (await page.request.get("/api/jwks")).json();
    const wellKnown = await (await page.request.get("/.well-known/jwks.json")).json();
    expect(wellKnown).toEqual(jwks);
    expect(JSON.stringify(jwks)).not.toMatch(/"d"\s*:/); // a public key set never contains the private part

    // jose is ESM-only and this spec is loaded as CommonJS (Node 20), so it is imported where it is used
    const { createLocalJWKSet, jwtVerify } = await import("jose");
    const { payload, protectedHeader } = await jwtVerify(token, createLocalJWKSet(jwks), { issuer: "tessera", audience: "tessera-door" });
    expect(protectedHeader.alg).toBe("EdDSA");
    expect(payload.exp! - payload.iat!).toBeLessThanOrEqual(60);
    // the token names ids only: no email, no name
    expect(Object.keys(payload).sort()).toEqual(["aud", "eid", "exp", "iat", "iss", "tid", "ver"]);
    expect(JSON.stringify(payload)).not.toMatch(/maya|@|Rusu/i);
  });

  test("the code refreshes by itself (a second token request, on schedule) and the QR keeps decoding", async ({ page }) => {
    // Count token requests. Installing the fake clock BEFORE the page loads lets us fast-forward the real schedule
    // (45 s plus or minus 2 s jitter) without waiting. The server still signs with its own clock, so we assert on the
    // request being made and the QR staying valid, not on the two tokens differing (within one second they are identical).
    await login(page, "maya@demo.tessera.test");
    await page.clock.install();
    // Record the PAGE's own clock when each token request leaves it. The interval between the first two is the real
    // schedule, whatever the harness overhead. The page sets it to 45 s +/- 2 s from the server time.
    await page.addInitScript(() => {
      const w = window as unknown as { __tokenAt: number[] };
      w.__tokenAt = [];
      const orig = window.fetch.bind(window);
      window.fetch = (input, init) => {
        const url = typeof input === "string" ? input : input instanceof Request ? input.url : String(input);
        if (/\/api\/tickets\/[^/]+\/token/.test(url)) w.__tokenAt.push(Date.now());
        return orig(input, init);
      };
    });
    await openFirstTicket(page);
    await decodeQr(page);
    const asked = () => page.evaluate(() => (window as unknown as { __tokenAt: number[] }).__tokenAt.length);
    expect(await asked()).toBe(1); // the first code
    for (let sec = 0; sec < 60 && (await asked()) < 2; sec++) {
      await page.clock.runFor(1000);
      await page.waitForTimeout(40);
    }
    const at = await page.evaluate(() => (window as unknown as { __tokenAt: number[] }).__tokenAt);
    expect(at.length, "the page never asked for a new code").toBeGreaterThanOrEqual(2);
    const gap = (at[1]! - at[0]!) / 1000;
    // 45 s +/- 2 s: a refresh at 20 s (too eager) or never (too late) fails here
    expect(gap).toBeGreaterThanOrEqual(43);
    expect(gap).toBeLessThanOrEqual(47.5);
    expect((await decodeQr(page)).split(".")).toHaveLength(3);
  });

  test("the written ticket code and an honest note are shown (never 'fraud-proof')", async ({ page }) => {
    await login(page, "maya@demo.tessera.test");
    await openFirstTicket(page);
    // the wallet list stays mounted but hidden after navigating, so look only at the visible ticket code
    await expect(page.getByText(await codeOf("maya@demo.tessera.test")).and(page.locator(":visible"))).toBeVisible();
    const body = await page.locator("main:visible").innerText();
    expect(body).toContain("Staff also check your name");
    expect(body.toLowerCase()).not.toMatch(/fraud[- ]proof|unforgeable|100% secure/);
  });

  test("a refunded ticket shows no QR at all, only why", async ({ page }) => {
    await login(page, "radu@seed.demo.test");
    await openFirstTicket(page);
    await expect(page.getByText("This ticket was refunded and can no longer be used.")).toBeVisible();
    await expect(page.getByRole("img", { name: /Entry QR code/ })).toHaveCount(0);
    // and the server refuses to mint one even if the page is bypassed
    const id = page.url().split("/").pop();
    const status = await page.evaluate(async (i) => (await fetch(`/api/tickets/${i}/token`)).status, id);
    expect(status).toBe(409);
  });

  test("someone else's ticket is a 404 in the page AND in the token API", async ({ page, browser }) => {
    await login(page, "maya@demo.tessera.test");
    await openFirstTicket(page);
    const url = page.url();
    const id = url.split("/").pop();

    const other = await browser.newPage();
    await login(other, "luca@demo.tessera.test");
    const theirs = await other.goto(url);
    const missing = await other.goto("/account/tickets/00000000-0000-0000-0000-000000000000");
    expect(theirs?.status()).toBe(missing?.status());
    await expect(other.getByRole("heading", { name: "We could not find that page." })).toBeVisible();
    expect(await other.evaluate(async (i) => (await fetch(`/api/tickets/${i}/token`)).status, id)).toBe(404);
    await other.close();
  });

  test("the token endpoint needs a session", async ({ page }) => {
    await page.goto("/");
    expect(await page.evaluate(async () => (await fetch("/api/tickets/00000000-0000-0000-0000-000000000000/token")).status)).toBe(401);
  });
});

test.describe("Wallet: a ticket bought just now appears without a manual refresh", () => {
  test("pay for a ticket, follow the link, and the new ticket opens with a working QR", async ({ page }) => {
    await login(page, "luca@demo.tessera.test");
    await page.goto("/events/concrete-sunrise");
    await page.getByRole("button", { name: "Get tickets" }).click();
    await page.getByRole("textbox", { name: "Test card number" }).fill("4242 4242 4242 4242");
    await page.getByRole("button", { name: /^Pay/ }).click();
    await expect(page.getByRole("heading", { level: 1, name: "You're in." })).toBeVisible({ timeout: 20_000 });
    await page.getByRole("link", { name: "Open ticket" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Concrete Sunrise" })).toBeVisible();
    const token = await decodeQr(page);
    expect(token.split(".")).toHaveLength(3);
  });
});

test.describe("Wallet: accessibility and responsiveness", () => {
  test("the list and the ticket have no serious axe violations; the ticket fits a phone", async ({ page }) => {
    await login(page, "maya@demo.tessera.test");
    await page.setViewportSize({ width: 390, height: 844 });
    for (const open of [false, true]) {
      if (open) await openFirstTicket(page); else await page.goto("/account/tickets");
      await page.waitForLoadState("networkidle");
      const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
      const bad = r.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
      expect(bad.map((v) => `${v.id}: ${v.help} (${v.nodes.length}) ${v.nodes[0]?.target}`)).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    }
    await page.screenshot({ path: "test-results/shots/phone-ticket.png" });
  });

  test("the ticket decodes at phone size too", async ({ page }) => {
    await login(page, "maya@demo.tessera.test");
    await page.setViewportSize({ width: 360, height: 740 });
    await openFirstTicket(page);
    expect((await decodeQr(page)).split(".")).toHaveLength(3);
  });
});
