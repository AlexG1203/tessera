import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

/** Should-have S8 (the e2e server runs with FEATURE_MAP=true). The map is supplementary: the list is complete without it. */
const MAP = "Map of the events in the list";

test.describe("Map view (S8)", () => {
  /** Open every marker in turn (closing the previous popup first, so it cannot cover the next marker) and collect the events each popup lists. */
  const collectFromMarkers = async (page: import("@playwright/test").Page) => {
    const dots = page.getByRole("region", { name: MAP }).locator(".leaflet-marker-icon");
    const seen = new Set<string>();
    const count = await dots.count();
    for (let i = 0; i < count; i++) {
      await page.keyboard.press("Escape");
      await expect(page.locator(".leaflet-popup")).toHaveCount(0);
      await dots.nth(i).scrollIntoViewIfNeeded();
      await dots.nth(i).click();
      await expect(page.locator(".leaflet-popup-content li").first()).toBeVisible();
      for (const t of await page.locator(".leaflet-popup-content li p.font-semibold").allInnerTexts()) seen.add(t.replace(/^\d+\.\s*/, ""));
    }
    return { seen: [...seen].sort(), markers: count };
  };

  test("Explore offers List and Map; every event of the list can be reached from the map, and a popup opens the event", async ({ page }) => {
    await page.goto("/explore");
    await expect(page.getByRole("navigation", { name: "View" }).getByRole("link", { name: "List" })).toHaveAttribute("aria-current", "page");
    const listTitles = await page.locator("main article h3").allInnerTexts();
    expect(listTitles.length).toBeGreaterThan(0);

    await page.getByRole("navigation", { name: "View" }).getByRole("link", { name: "Map" }).click();
    await expect(page).toHaveURL(/view=map/);
    const map = page.getByRole("region", { name: MAP });
    await expect(map).toBeVisible({ timeout: 15_000 });
    await expect(map.locator(".leaflet-marker-icon").first()).toBeVisible();
    // the list is still there, in the same order, beneath the map
    expect(await page.locator("main article h3").allInnerTexts()).toEqual(listTitles);

    // open EVERY marker: together the popups list exactly the list's events (nothing lost, nothing invented)
    const { seen, markers } = await collectFromMarkers(page);
    expect(seen).toEqual([...listTitles].sort());
    expect(markers).toBeLessThan(listTitles.length); // neighbouring venues share a dot

    // a popup leads to the event page
    await map.locator(".leaflet-marker-icon").first().scrollIntoViewIfNeeded();
    await map.locator(".leaflet-marker-icon").first().click();
    await page.locator(".leaflet-popup-content").getByRole("link", { name: "Open event" }).first().click();
    await expect(page).toHaveURL(/\/events\//);
  });

  test("the map follows the filters, and switching back to List keeps them", async ({ page }) => {
    await page.goto("/explore?city=Bucharest&view=map");
    const map = page.getByRole("region", { name: MAP });
    await expect(map).toBeVisible({ timeout: 15_000 });
    await expect(map.locator(".leaflet-marker-icon").first()).toBeVisible();
    const n = await page.locator("main article h3").count();
    // every marker's popup lists its events; across all markers they are exactly the Bucharest events of the list
    const listTitles = await page.locator("main article h3").allInnerTexts();
    expect((await collectFromMarkers(page)).seen).toEqual([...listTitles].sort());
    await expect(page.getByText(new RegExp(`${n} of ${n} events on this page have a place on the map`))).toBeVisible();
    await page.getByRole("navigation", { name: "View" }).getByRole("link", { name: "List" }).click();
    await expect(page).not.toHaveURL(/view=map/);
    await expect(page).toHaveURL(/city=Bucharest/);
    await expect(page.getByRole("region", { name: MAP })).toHaveCount(0);
  });

  test("a failing tile server leaves a working map: the page does not break and markers still open", async ({ page }) => {
    await page.route("https://tile.openstreetmap.org/**", (r) => r.abort());
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto("/explore?view=map");
    await expect(page.getByRole("region", { name: MAP }).locator(".leaflet-marker-icon").first()).toBeVisible({ timeout: 15_000 });
    await expect(page.locator("main article h3").first()).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("the policy allows the tile host and nothing else new, and the page raises no CSP violation", async ({ page }) => {
    await page.addInitScript(() => {
      document.addEventListener("securitypolicyviolation", (e) => {
        const w = window as unknown as { __v?: string[] };
        (w.__v ??= []).push(`${e.violatedDirective} ${e.blockedURI}`);
      });
    });
    const res = await page.goto("/explore?view=map");
    const csp = res!.headers()["content-security-policy"]!;
    expect(csp).toContain("img-src 'self' data: blob: https://tile.openstreetmap.org");
    expect(csp).toContain("default-src 'self'");
    expect(csp).not.toMatch(/script-src[^;]*openstreetmap/);
    await expect(page.getByRole("region", { name: MAP }).locator(".leaflet-marker-icon").first()).toBeVisible({ timeout: 15_000 });
    await page.waitForLoadState("networkidle");
    const seen = (await page.evaluate(() => (window as unknown as { __v?: string[] }).__v)) ?? [];
    expect(seen).toEqual([]);
  });

  test("the map page has no serious axe violations and does not scroll sideways on a phone", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/explore?view=map");
    await expect(page.getByRole("region", { name: MAP }).locator(".leaflet-marker-icon").first()).toBeVisible({ timeout: 15_000 });
    await page.waitForLoadState("networkidle");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    expect(r.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.id}: ${v.help} ${v.nodes[0]?.target}`)).toEqual([]);
  });
});
