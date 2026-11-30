import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

/**
 * One sweep over every kind of page, at phone, tablet and desktop width: nothing scrolls sideways, there is exactly one h1, the
 * page has a landmark to jump to, and axe finds nothing serious. Feature specs go deeper; this one guarantees no page is skipped.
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

const WIDTHS = [[390, 844], [768, 1024], [1280, 800]] as const;

async function inspect(page: Page, label: string) {
  await page.waitForLoadState("networkidle");
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, `${label}: scrolls sideways by ${overflow}px`).toBeLessThanOrEqual(0);
  await expect(page.getByRole("heading", { level: 1 }), `${label}: exactly one h1`).toHaveCount(1);
  const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  const bad = r.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(bad.map((v) => `${v.id}: ${v.help} (${v.nodes.length}) ${v.nodes[0]?.target}`), label).toEqual([]);
}

test.describe("every page, three widths", () => {
  test("public pages", async ({ page }) => {
    for (const [w, h] of WIDTHS) {
      await page.setViewportSize({ width: w, height: h });
      for (const path of ["/", "/explore", "/ask", "/ask?q=jazz+in+Constanta", "/ask?q=zzzz+qqqq", "/login", "/register", "/events/nocturne-warehouse-07", "/events/does-not-exist", "/o/nocturne-collective"]) {
        await page.goto(path);
        await inspect(page, `${path} at ${w}px`);
      }
    }
  });

  test("the footer says what is simulated", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByText(/^Demo status:/)).toContainText(/payments simulated/);
    await expect(page.getByText(/^Demo status:/)).toContainText(/Ask in rules mode/);
  });

  test("attendee pages", async ({ page }) => {
    await login(page, "maya@demo.tessera.test");
    for (const [w, h] of WIDTHS) {
      await page.setViewportSize({ width: w, height: h });
      await page.goto("/account/tickets");
      await inspect(page, `/account/tickets at ${w}px`);
      await page.locator("a", { hasText: "Nocturne: Warehouse 07" }).first().click();
      await expect(page.getByRole("img", { name: /Entry QR code/ })).toBeVisible();
      await inspect(page, `ticket at ${w}px`);
    }
  });

  test("studio pages", async ({ page }) => {
    await login(page, "dani@nocturne.demo.test");
    for (const [w, h] of WIDTHS) {
      await page.setViewportSize({ width: w, height: h });
      for (const path of ["/studio", "/studio/events", "/studio/analytics"]) {
        await page.goto(path);
        await inspect(page, `${path} at ${w}px`);
      }
    }
    await page.goto("/studio/events");
    await page.getByRole("link", { name: /Nocturne: Warehouse 07/ }).first().click();
    await expect(page).toHaveURL(/\/studio\/events\/[0-9a-f-]{36}/);
    // every tab of a live event (the flag-gated ones too), at every width: the tab bar itself once ran off a phone when a fifth tab arrived
    const base = page.url().split("?")[0]!;
    for (const [w, h] of WIDTHS) {
      await page.setViewportSize({ width: w, height: h });
      for (const tab of ["overview", "tickets", "attendees", "promo", "settings"]) {
        await page.goto(`${base}?tab=${tab}`);
        await inspect(page, `studio event ${tab} at ${w}px`);
      }
    }
  });

  test("door page", async ({ page }) => {
    await login(page, "tudor@nocturne.demo.test");
    await expect(page).toHaveURL(/\/door\//);
    for (const [w, h] of WIDTHS) {
      await page.setViewportSize({ width: w, height: h });
      await page.reload();
      await inspect(page, `door at ${w}px`);
    }
  });
});
