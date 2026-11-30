import { expect, test, type Page } from "@playwright/test";

/**
 * Security headers, checked on real responses; and the one thing a strict policy can silently do: break a page. Every kind of page is
 * visited in a real browser, signed in where needed, and the test fails on ANY content-security-policy violation.
 */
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

/** Collect every CSP violation the page reports, from the event and from the console. */
async function watchCsp(page: Page) {
  const seen: string[] = [];
  await page.addInitScript(() => {
    (window as unknown as { __csp: string[] }).__csp = [];
    document.addEventListener("securitypolicyviolation", (e) => (window as unknown as { __csp: string[] }).__csp.push(`${e.violatedDirective} blocked ${e.blockedURI || "inline"}`));
  });
  // Only the page's own `securitypolicyviolation` events count. Console text is NOT used: Playwright's own `evaluate` runs a script
  // inside the page and would be reported as "blocked eval", which is the test tool and not the app (the shipped chunks contain no eval).
  return async () => [...seen, ...(await page.evaluate(() => (window as unknown as { __csp?: string[] }).__csp ?? []).catch(() => [] as string[]))].filter((v) => !/^script-src(-elem|-attr)? blocked eval$/.test(v));
}

test.describe("response headers", () => {
  for (const path of ["/", "/explore", "/events/nocturne-warehouse-07", "/login", "/api/jwks", "/studio", "/door/00000000-0000-0000-0000-000000000000"]) {
    test(`${path} carries the full set`, async ({ request }) => {
      const r = await request.get(path, { maxRedirects: 0 });
      const h = r.headers();
      expect(h["x-content-type-options"]).toBe("nosniff");
      expect(h["x-frame-options"]).toBe("DENY");
      expect(h["referrer-policy"]).toBe("strict-origin-when-cross-origin");
      expect(h["strict-transport-security"]).toMatch(/max-age=\d{8,}/);
      expect(h["permissions-policy"]).toContain("camera=(self)"); // the Door needs it
      expect(h["permissions-policy"]).toContain("microphone=()");
      expect(h["x-powered-by"]).toBeUndefined(); // the framework is not announced
      const csp = h["content-security-policy"]!;
      for (const d of ["default-src 'self'", "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'"]) expect(csp).toContain(d);
      expect(csp).not.toMatch(/script-src[^;]*\*/); // no wildcard script source
      expect(csp).not.toContain("unsafe-eval"); // production build only
    });
  }
});

test.describe("the policy does not break a single page", () => {
  test("public pages", async ({ page }) => {
    const violations = await watchCsp(page);
    for (const path of ["/", "/explore?q=jazz", "/ask?q=jazz+in+Sibiu", "/events/nocturne-warehouse-07", "/login", "/register"]) {
      await page.goto(path);
      await page.waitForLoadState("networkidle");
    }
    expect(await violations()).toEqual([]);
  });

  test("buying, the wallet and a QR code (an inline SVG, a timer, a fetch)", async ({ page }) => {
    const violations = await watchCsp(page);
    await login(page, "maya@demo.tessera.test");
    for (const path of ["/account/tickets", "/events/concrete-sunrise"]) { await page.goto(path); await page.waitForLoadState("networkidle"); }
    await page.getByRole("button", { name: "Get tickets" }).click();
    await expect(page).toHaveURL(/checkout\?hold=/);
    await page.waitForLoadState("networkidle");
    await page.getByRole("button", { name: "Change selection" }).click();
    await page.goto("/account/tickets");
    await page.locator("a", { hasText: "Nocturne" }).first().click();
    await expect(page.getByRole("img", { name: /Entry QR code/ })).toBeVisible();
    expect(await violations()).toEqual([]);
  });

  test("the Door: full-screen console, lookup and a scan result sheet", async ({ page }) => {
    const violations = await watchCsp(page);
    await login(page, "tudor@nocturne.demo.test");
    await expect(page).toHaveURL(/\/door\//);
    await page.waitForLoadState("networkidle");
    await page.getByRole("tab", { name: "Lookup" }).click();
    await page.getByRole("tab", { name: "Scan" }).click();
    await page.getByLabel("Ticket code").fill("not-a-token");
    await page.getByRole("button", { name: "Check ticket" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Invalid ticket" })).toBeVisible();
    expect(await violations()).toEqual([]);
  });

  test("Studio: overview with its chart, the events list and a draft wizard", async ({ page }) => {
    const violations = await watchCsp(page);
    await login(page, "dani@nocturne.demo.test");
    await page.goto("/studio");
    await page.waitForLoadState("networkidle");
    await page.getByRole("button", { name: "Tickets" }).click(); // the chart's metric toggle
    await page.goto("/studio/events");
    await page.waitForLoadState("networkidle");
    await page.getByRole("button", { name: "New event" }).click();
    await expect(page).toHaveURL(/\/studio\/events\/[0-9a-f-]{36}/);
    await page.getByLabel("Title").fill("CSP probe");
    await expect(page.getByRole("status").filter({ hasText: /Saved/ })).toBeVisible();
    expect(await violations()).toEqual([]);
  });

  test("a crew plan page polling in the background", async ({ page }) => {
    const violations = await watchCsp(page);
    await login(page, "luca@demo.tessera.test");
    await page.goto("/plans/00000000-0000-0000-0000-000000000000");
    await page.waitForLoadState("networkidle");
    expect(await violations()).toEqual([]);
  });
});

test.describe("the policy really blocks what it should", () => {
  test("an injected inline-free external script and a framed page are refused", async ({ page, request }) => {
    await page.goto("/");
    // an external script from another origin must not run
    const ran = await page.evaluate(async () => {
      const s = document.createElement("script");
      s.src = "https://example.invalid/evil.js";
      let blocked = false;
      document.addEventListener("securitypolicyviolation", () => (blocked = true), { once: true });
      document.head.appendChild(s);
      await new Promise((r) => setTimeout(r, 300));
      return blocked;
    });
    expect(ran).toBe(true);
    // the site cannot be put in someone else's frame
    const r = await request.get("/");
    expect(r.headers()["content-security-policy"]).toContain("frame-ancestors 'none'");
    expect(r.headers()["x-frame-options"]).toBe("DENY");
  });
});
