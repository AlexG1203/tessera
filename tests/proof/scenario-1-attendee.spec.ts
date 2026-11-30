import { expect, test, type Page } from "@playwright/test";
import { Client } from "pg";

/**
 * SCENARIO 1: the attendee (blueprint, "Scenario 1", 8 steps). One continuous story from a freshly reset demo world, in the order
 * a person would demo it. The server runs a 25 second Crew hold (the blueprint demo uses 90). Maya hosts, Luca joins from a second
 * browser. The numbers the blueprint promises are asserted: General Admission 60, then 57, then 58.
 */
const PASSWORD = "Demo!2026";
const db = async <T,>(fn: (c: Client) => Promise<T>) => { const c = new Client({ connectionString: process.env.SUPABASE_DB_URL }); await c.connect(); try { return await fn(c); } finally { await c.end(); } };
const gaLeft = () => db(async (c) => Number((await c.query(
  "select (t.quantity_total - t.quantity_sold - tier_held(t.id))::int a from ticket_types t join events e on e.id = t.event_id where e.slug = 'nocturne-warehouse-07' and t.name = 'General Admission'")).rows[0].a));

async function login(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await Promise.all([
    page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.startsWith("/login")),
    page.getByRole("button", { name: "Sign in" }).click(),
  ]);
}
const secondsOf = (t: string) => { const [m, s] = t.split(":").map(Number); return m! * 60 + s!; };
const timer = (p: Page) => p.locator("[aria-hidden='true'].tabular").first().innerText();

test("Scenario 1: ask, choose, buy with friends, pay, let the hold expire, open the ticket", async ({ page, browser }) => {
  // 1. Open the platform: the feed loads with the hero and collections
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Find the night");
  await expect(page.getByRole("heading", { name: "This weekend" })).toBeVisible();
  // "under 2 s" is measured by the BROWSER's own clock, from the start of the navigation to the page being usable. Timing around
  // goto() would also count opening a fresh browser tab, which is the test tool and not the app.
  const ms = await page.evaluate(() => { const n = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming; return Math.round(n.domContentLoadedEventEnd - n.startTime); });
  expect(ms, `the feed became usable in ${ms} ms`).toBeLessThan(2000);

  // 2. Ask: the interpreted filters, and exactly Nocturne first, then Concrete Sunrise, each with a reason
  await page.getByRole("search", { name: "Ask Tessera" }).getByRole("searchbox").fill("electronic in Bucharest this weekend under 40 euros");
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  await expect(page).toHaveURL(/\/ask\?q=/);
  const chips = page.getByRole("list", { name: "Filters we understood" });
  for (const c of ["Electronic", "Bucharest", "This weekend", "Under €40.00"]) await expect(chips).toContainText(c);
  await expect(page.locator("main:visible article h3")).toHaveText(["Nocturne: Warehouse 07", "Concrete Sunrise"]);
  await expect(page.locator("main:visible article", { hasText: "Nocturne: Warehouse 07" })).toContainText("From €29.52, under your €40.00 limit");

  // 3. Open Nocturne: lineup, tiers and live availability (Early Bird sold out, GA 60 left, Fast Lane 50 left), all-in prices
  await page.getByRole("link", { name: "Nocturne: Warehouse 07" }).first().click();
  await expect(page).toHaveURL(/\/events\/nocturne-warehouse-07/);
  await expect(page.getByRole("heading", { name: "Lineup" })).toBeVisible();
  const picker = page.getByRole("region", { name: "Tickets" });
  await expect(picker.getByRole("radio", { name: /Early Bird/ })).toBeDisabled();
  await expect(picker).toContainText("€29.52");
  await expect(picker).toContainText("€42.00");
  expect(await gaLeft()).toBe(60);
  await expect(picker.getByRole("radio", { name: /General Admission/ }).locator("xpath=ancestor::label")).toContainText("60 left");
  await expect(picker.getByRole("radio", { name: /Fast Lane/ }).locator("xpath=ancestor::label")).toContainText("50 left");

  // 4. Three General Admission as a Crew Plan: seats, invite link, one countdown, and GA shows 57 to everyone else
  await login(page, "maya@demo.tessera.test");
  await page.goto("/events/nocturne-warehouse-07");
  await page.getByRole("radio", { name: /General Admission/ }).check();
  await page.getByRole("button", { name: "Buy with friends" }).click();
  await expect(page.getByRole("dialog", { name: "Buy with friends" }).locator("output")).toHaveText("3"); // the plan defaults to 3 seats
  await page.getByRole("button", { name: "Create plan" }).click();
  await expect(page).toHaveURL(/\/plans\/[0-9a-f-]{36}/);
  const plan = page.url();
  await expect(page.getByRole("list", { name: "Seats" }).getByRole("listitem")).toHaveCount(3);
  await expect(page.getByLabel("Plan link")).toHaveValue(plan);
  expect(await gaLeft()).toBe(57);

  // 5. Luca opens the link in a second browser, claims a seat and pays; the other seat stays unclaimed
  const luca = await browser.newPage();
  await login(luca, "luca@demo.tessera.test");
  await luca.goto(plan);
  await luca.getByRole("button", { name: "Join this plan" }).click();
  await expect(luca.getByText("Luca P. (you)")).toBeVisible();
  const [a, b] = [secondsOf(await timer(page)), secondsOf(await timer(luca))];
  expect(Math.abs(a - b)).toBeLessThanOrEqual(2); // one shared countdown, the same in both browsers
  await luca.getByRole("link", { name: /^Pay/ }).click();
  await luca.getByRole("textbox", { name: "Test card number" }).fill("4242 4242 4242 4242");
  await luca.getByRole("button", { name: /^Pay/ }).click();
  await expect(luca.getByRole("heading", { level: 1, name: "You're in." })).toBeVisible({ timeout: 20_000 });

  // 6. Maya pays: confirming, then paid; her seat is paid
  await page.getByRole("link", { name: /^Pay/ }).click();
  await expect(page).toHaveURL(/checkout\?plan=/);
  await expect(page.getByText("Prototype: no real card is ever charged.")).toBeVisible(); // the mock provider is disclosed
  await page.getByRole("textbox", { name: "Test card number" }).fill("4242 4242 4242 4242");
  await page.getByRole("button", { name: /^Pay/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "You're in." })).toBeVisible({ timeout: 20_000 });
  await page.goto(plan);
  await expect(page.getByRole("listitem").filter({ hasText: "Maya R." })).toContainText("Paid");
  await expect(page.getByRole("listitem").filter({ hasText: "Luca P." })).toContainText("Paid");
  await expect(page.getByRole("listitem").filter({ hasText: "Open seat" })).toHaveCount(1);

  // 7. The hold expires: the unclaimed seat is released, the plan is partially completed, GA shows 58, the two tickets are untouched
  await expect(page.getByText(/Time ran out\. Seats that were paid keep their tickets/)).toBeVisible({ timeout: 45_000 });
  expect(await gaLeft()).toBe(58);
  // the two tickets bought just now are untouched. Each of them also holds the one ticket the demo world seeded for them, so 4 in total.
  const bought = await db(async (c) => Number((await c.query(
    "select count(*) n from tickets t join profiles p on p.id = t.owner_id join events e on e.id = t.event_id where e.slug = 'nocturne-warehouse-07' and p.email in ('maya@demo.tessera.test','luca@demo.tessera.test') and t.status = 'valid'")).rows[0].n));
  expect(bought).toBe(4);
  await luca.close();

  // 8. The wallet: a status badge and a QR that refreshes with a visible countdown
  await page.goto("/account/tickets");
  await expect(page.getByRole("region", { name: "Upcoming" })).toContainText("Nocturne: Warehouse 07");
  await page.locator("a", { hasText: "Nocturne: Warehouse 07" }).first().click();
  await expect(page.getByText("Valid", { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("img", { name: /Entry QR code/ })).toBeVisible();
  await expect(page.getByText(/Refreshes automatically · valid for \d+s/)).toBeVisible();
});

test("Scenario 1, single-buyer variation: Maya buys one Concrete Sunrise ticket (16.00) with no plan", async ({ page }) => {
  await login(page, "maya@demo.tessera.test");
  await page.goto("/events/concrete-sunrise");
  await expect(page.getByRole("region", { name: "Tickets" })).toContainText("€16.00");
  await page.getByRole("button", { name: "Get tickets" }).click();
  await expect(page).toHaveURL(/checkout\?hold=/);
  await expect(page.getByRole("button", { name: "Pay €16.00" })).toBeVisible();
  await page.getByRole("textbox", { name: "Test card number" }).fill("4242 4242 4242 4242");
  await page.getByRole("button", { name: /^Pay/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "You're in." })).toBeVisible({ timeout: 20_000 });
  // the success criterion: no order exists without a payment attempt
  const orphans = await db(async (c) => Number((await c.query("select count(*) n from orders o where not exists (select 1 from payments p where p.order_id = o.id)")).rows[0].n));
  expect(orphans).toBe(0);
});
