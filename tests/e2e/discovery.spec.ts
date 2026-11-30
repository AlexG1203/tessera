import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

/** F1 Discovery in a real browser, against the seeded demo world. */
const card = (page: import("@playwright/test").Page, title: string) => page.getByRole("link", { name: title, exact: true });

test.describe("Home feed", () => {
  test("shows the hero, the Ask bar and collections, with fees-included prices", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Find the night");
    await expect(page.getByRole("search", { name: "Ask Tessera" })).toBeVisible();
    // the flagship event is the hero
    await expect(card(page, "Nocturne: Warehouse 07").first()).toBeVisible();
    await expect(page.getByRole("heading", { name: "This weekend" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Popular this week" })).toBeVisible();
    // all-in price of the cheapest buyable Nocturne ticket (Early Bird is sold out): 29.52
    await expect(page.locator("article", { hasText: "Nocturne: Warehouse 07" }).first()).toContainText("€29.52");
  });

  test("the weekend rail holds the demo's three weekend events and not an out-of-window one", async ({ page }) => {
    await page.goto("/");
    const rail = page.locator("section", { has: page.getByRole("heading", { name: "This weekend" }) });
    await expect(rail).toContainText("Nocturne: Warehouse 07");
    await expect(rail).toContainText("Concrete Sunrise");
    await expect(rail).toContainText("Halcyon Arena Night");
    await expect(rail).not.toContainText("Mercury Hall");
  });

  test("a sold-out event says so honestly and does not show a price", async ({ page }) => {
    await page.goto("/explore?q=lowlight");
    const lowlight = page.locator("article", { hasText: "Lowlight" });
    await expect(lowlight).toContainText("Sold out");
    await expect(lowlight).not.toContainText("€12.88");
  });

  test("no emoji anywhere in the interface", async ({ page }) => {
    await page.goto("/");
    const text = await page.locator("body").innerText();
    expect(text).not.toMatch(/\p{Extended_Pictographic}/u);
  });
});

test.describe("Explore: filters live in the URL", () => {
  test("shows all 14 published events and never a completed one", async ({ page }) => {
    await page.goto("/explore");
    await expect(page.getByRole("heading", { name: "14 events" })).toBeVisible();
    await expect(page.getByText("Autumn Lights")).toHaveCount(0);
    await expect(page.getByText("Velvet Basement")).toHaveCount(0);
  });

  test("the filters of the first Ask demo query return exactly Nocturne then Concrete Sunrise", async ({ page }) => {
    await page.goto("/explore?tag=electronic&city=Bucharest&from=2026-12-04&to=2026-12-06&maxPrice=40&sort=popular");
    await expect(page.getByRole("heading", { name: "2 events" })).toBeVisible();
    const titles = await page.locator("article h3").allInnerTexts();
    expect(titles).toEqual(["Nocturne: Warehouse 07", "Concrete Sunrise"]);
  });

  test("clicking a filter updates the URL, the results and survives a reload", async ({ page }) => {
    await page.goto("/explore");
    await page.getByRole("button", { name: "Conference", exact: true }).first().click();
    await expect(page).toHaveURL(/category=conference/);
    await expect(page.getByRole("heading", { name: "2 events" })).toBeVisible();
    await page.reload();
    await expect(page.getByRole("heading", { name: "2 events" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Conference", exact: true }).first()).toHaveAttribute("aria-pressed", "true");
  });

  test("the back button restores the previous filters", async ({ page }) => {
    await page.goto("/explore?category=conference");
    await expect(page.getByRole("heading", { name: "2 events" })).toBeVisible();
    await page.goto("/explore");
    await expect(page.getByRole("heading", { name: "14 events" })).toBeVisible();
    await page.goBack();
    await expect(page.getByRole("heading", { name: "2 events" })).toBeVisible();
  });

  test("an empty result gives one sentence and one action that works", async ({ page }) => {
    await page.goto("/explore?tag=jazz&city=Constanta");
    await expect(page.getByText("No events match those filters.")).toBeVisible();
    await page.getByRole("link", { name: "Show every city" }).click();
    await expect(page).toHaveURL(/tag=jazz/);
    await expect(page.locator("article h3")).toHaveText(["Old Town Jazz Nights"]);
  });

  test("a hand-edited, garbage URL does not break the page", async ({ page }) => {
    const res = await page.goto("/explore?category=zzz&from=banana&maxPrice=-5&sort=hax&page=99999&city=%00");
    expect(res?.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1, name: "Explore" })).toBeVisible();
    // a heading alone proves nothing: a section can crash behind it. The results must have rendered, with no error boundary.
    await expect(page.getByRole("heading", { name: /^(\d+ events?|No events)$/ })).toBeVisible();
    expect(await page.content()).not.toMatch(/digest|Application error|Something went wrong/);
  });

  test("text search finds an event by a performer", async ({ page }) => {
    await page.goto("/explore?q=mira+voss");
    await expect(page.locator("article h3")).toHaveText(["Nocturne: Warehouse 07"]);
  });

  test("each card links to its event page", async ({ page }) => {
    await page.goto("/explore?q=nocturne");
    const href = await page.getByRole("link", { name: "Nocturne: Warehouse 07" }).first().getAttribute("href");
    expect(href).toBe("/events/nocturne-warehouse-07");
  });
});

test.describe("Discovery: accessibility and responsiveness (T18)", () => {
  for (const path of ["/", "/explore", "/explore?tag=electronic&city=Bucharest"]) {
    test(`${path} has no serious or critical axe violations`, async ({ page }) => {
      await page.goto(path);
      await page.waitForLoadState("networkidle");
      const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
      const bad = r.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
      expect(bad.map((v) => `${v.id}: ${v.help} (${v.nodes.length}) ${v.nodes[0]?.target}`)).toEqual([]);
    });
  }

  for (const [name, width, height] of [["phone", 390, 844], ["tablet", 768, 1024], ["desktop", 1280, 800]] as const) {
    test(`no horizontal page scroll and a screenshot at ${name} (${width}px)`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      for (const path of ["/", "/explore"]) {
        await page.goto(path);
        await page.waitForLoadState("networkidle");
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(overflow, `${path} at ${width}px overflows horizontally by ${overflow}px`).toBeLessThanOrEqual(0);
        await page.screenshot({ path: `test-results/shots/${name}${path === "/" ? "-home" : "-explore"}.png`, fullPage: false });
      }
    });
  }

  test("the filters are fully usable by keyboard", async ({ page }) => {
    await page.goto("/explore");
    const btn = page.getByRole("button", { name: "Festival", exact: true }).first();
    await btn.focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/category=festival/);
    await expect(page.getByRole("heading", { name: /\d+ events?/ })).toBeVisible();
  });
});
