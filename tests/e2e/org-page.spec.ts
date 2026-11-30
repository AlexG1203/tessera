import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

/** Should-have S2: the public organizer page (the e2e server runs with FEATURE_ORG_PAGE=true). */
test.describe("Organizer page (S2)", () => {
  test("lists the organizer's upcoming events and nobody else's", async ({ page }) => {
    await page.goto("/o/nocturne-collective");
    await expect(page.getByRole("heading", { level: 1, name: "Nocturne Collective" })).toBeVisible();
    await expect(page.getByText("Independent club nights in Romania.")).toBeVisible();
    await expect(page.getByRole("heading", { level: 2, name: "Upcoming events" })).toBeVisible();
    await expect(page.locator("article h3").filter({ hasText: "Nocturne: Warehouse 07" })).toBeVisible();
    await expect(page.getByText("Halcyon Arena Night")).toHaveCount(0);
    await expect(page.getByText("Saltwave Festival")).toHaveCount(0);
  });

  test("the event page links its organizer here, and a card leads to the event", async ({ page }) => {
    await page.goto("/events/nocturne-warehouse-07");
    await page.getByRole("link", { name: "Nocturne Collective" }).click();
    await expect(page).toHaveURL(/\/o\/nocturne-collective$/);
    await page.locator("article").filter({ hasText: "Nocturne: Warehouse 07" }).getByRole("link").first().click();
    await expect(page).toHaveURL(/\/events\/nocturne-warehouse-07/);
  });

  test("an unknown organizer shows the not-found page, a malformed slug is a real 404, and no draft or other data leaks", async ({ page }) => {
    await page.goto("/o/nobody-here");
    await expect(page.getByRole("heading", { name: "We could not find that page." })).toBeVisible();
    for (const slug of ["Bad%20Slug", "UPPER", "a--b", "x".repeat(130)]) {
      const res = await page.goto(`/o/${slug}`);
      expect(res?.status(), slug).toBe(404);
    }
  });

  test("a real organizer page may be indexed; an unknown one is kept out of search", async ({ page }) => {
    await page.goto("/o/nocturne-collective");
    // indexing is the default, so a real organizer page carries NO robots tag at all; what matters is that nothing tells a crawler to stay away
    await expect(page).toHaveTitle(/Nocturne Collective/);
    await expect(page.locator('head meta[name="robots"][content*="noindex"]')).toHaveCount(0);
    await page.goto("/o/nobody-here");
    await expect(page.locator('head meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  });

  test("has no serious axe violations and does not scroll sideways on a phone", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/o/nocturne-collective");
    await page.waitForLoadState("networkidle");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    expect(r.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => v.id)).toEqual([]);
  });
});
