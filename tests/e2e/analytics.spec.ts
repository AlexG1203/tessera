import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

/** Should-have S6 (the e2e server runs with FEATURE_ANALYTICS=true). The page's numbers are checked against a count made straight from the database. */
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
const counts = async () => {
  const { Client } = await import("pg");
  const c = new Client({ connectionString: process.env.SUPABASE_DB_URL });
  await c.connect();
  try {
    const r = await c.query(`select
      (select count(*) from inventory_holds h join events e on e.id = h.event_id join organizations o on o.id = e.organization_id where o.slug = 'nocturne-collective' and h.crew_plan_id is null) holds,
      (select count(*) from orders x join events e on e.id = x.event_id join organizations o on o.id = e.organization_id where o.slug = 'nocturne-collective' and x.crew_seat_id is null) orders,
      (select count(*) from orders x join events e on e.id = x.event_id join organizations o on o.id = e.organization_id where o.slug = 'nocturne-collective' and x.crew_seat_id is null and x.status in ('paid','partially_refunded')) paid`);
    return Object.fromEntries(Object.entries(r.rows[0]).map(([k, v]) => [k, Number(v)])) as { holds: number; orders: number; paid: number };
  } finally { await c.end(); }
};

test.describe("Analytics (S6)", () => {
  test("the funnel equals a count made from the database, and each step is no bigger than the one before", async ({ page }) => {
    await login(page, "dani@nocturne.demo.test");
    await page.getByRole("navigation", { name: "Studio" }).getByRole("link", { name: "Analytics" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Analytics" })).toBeVisible();
    await expect(page.getByRole("heading", { level: 2, name: "Checkout funnel" })).toBeVisible();
    const want = await counts();
    // each line is "<n><span>NN% of the step before</span>": the number is the line's own text node, before the span
    const first = (label: string) => page.getByRole("listitem").filter({ hasText: label }).locator("span.tabular").first()
      .evaluate((el) => Number((el.firstChild?.textContent ?? "").replace(/[^0-9]/g, "")));
    expect(await first("Checkouts started")).toBe(want.holds);
    expect(await first("Orders created")).toBe(want.orders);
    expect(await first("Orders paid")).toBe(want.paid);
    expect(want.paid).toBeLessThanOrEqual(want.orders);
    expect(want.orders).toBeLessThanOrEqual(want.holds);
    await expect(page.getByText(/Page views are not tracked/)).toBeVisible();
    await expect(page.getByRole("heading", { level: 2, name: "Revenue by ticket type" })).toBeVisible();
    await expect(page.getByRole("heading", { level: 2, name: "Where orders came from" })).toBeVisible();
    await expect(page.getByText("Halcyon Arena Night")).toHaveCount(0);
  });

  test("filtering to one event narrows the tables, and another organization's event id is ignored", async ({ page }) => {
    await login(page, "dani@nocturne.demo.test");
    await page.goto("/studio/analytics");
    await page.getByLabel("Event").selectOption({ label: "Nocturne: Warehouse 07" });
    await page.getByRole("button", { name: "Show" }).click();
    await expect(page).toHaveURL(/event=[0-9a-f-]{36}/);
    const tiers = page.getByRole("region", { name: "Revenue by ticket type, scrollable" });
    await expect(tiers).toContainText("Nocturne: Warehouse 07");
    await expect(tiers).not.toContainText("Concrete Sunrise");
    // an id from another organization is treated as "all events", with no error and no foreign data
    const { Client } = await import("pg");
    const c = new Client({ connectionString: process.env.SUPABASE_DB_URL });
    await c.connect();
    const foreign = (await c.query("select e.id from events e join organizations o on o.id = e.organization_id where o.slug = 'halcyon-live' limit 1")).rows[0].id as string;
    await c.end();
    const res = await page.goto(`/studio/analytics?event=${foreign}`);
    expect(res?.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1, name: "Analytics" })).toBeVisible();
    await expect(page.getByText("Halcyon Arena Night")).toHaveCount(0);
  });

  test("a viewer can read it; it has no serious axe violations and fits a phone", async ({ page }) => {
    await login(page, "mihai@nocturne.demo.test");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/studio/analytics");
    await expect(page.getByRole("heading", { level: 1, name: "Analytics" })).toBeVisible();
    await page.waitForLoadState("networkidle");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    expect(r.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => v.id)).toEqual([]);
  });
});
