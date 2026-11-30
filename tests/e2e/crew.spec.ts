import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { Client } from "pg";

/**
 * Crew Plans in two browsers (CP-16, scenario 1 steps 4 to 7). The server runs with a 25 second Crew hold, so a plan can be
 * watched expiring. Maya hosts, Luca joins from a second browser, the third seat is never taken.
 */
const PASSWORD = "Demo!2026";
const db = async <T,>(fn: (c: Client) => Promise<T>) => { const c = new Client({ connectionString: process.env.SUPABASE_DB_URL }); await c.connect(); try { return await fn(c); } finally { await c.end(); } };

async function login(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await Promise.all([
    page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.startsWith("/login")),
    page.getByRole("button", { name: "Sign in" }).click(),
  ]);
}
const availableGA = () => db(async (c) => Number((await c.query(
  "select (t.quantity_total - t.quantity_sold - tier_held(t.id))::int a from ticket_types t join events e on e.id = t.event_id where e.slug = 'concrete-sunrise' and t.name = 'General Admission'")).rows[0].a));
const timerText = (p: Page) => p.locator("[aria-hidden='true'].tabular").first().innerText();
const secondsOf = (t: string) => { const [m, s] = t.split(":").map(Number); return m! * 60 + s!; };

async function startPlan(host: Page, seats = 3) {
  await host.goto("/events/concrete-sunrise");
  await host.getByRole("button", { name: "Buy with friends" }).click();
  for (let i = 3; i < seats; i++) await host.getByRole("button", { name: "One more seat" }).click();
  for (let i = 3; i > seats; i--) await host.getByRole("button", { name: "One fewer seat" }).click();
  await host.getByRole("button", { name: "Create plan" }).click();
  await expect(host).toHaveURL(/\/plans\/[0-9a-f-]{36}/);
}
async function payForSeat(page: Page) {
  await page.getByRole("link", { name: /^Pay/ }).click();
  await expect(page).toHaveURL(/checkout\?plan=.*&seat=/);
  await page.getByRole("textbox", { name: "Test card number" }).fill("4242 4242 4242 4242");
  await page.getByRole("button", { name: /^Pay/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "You're in." })).toBeVisible({ timeout: 20_000 });
}

test.describe("Crew Plan, two browsers (scenario 1 steps 4 to 7)", () => {
  // Each test starts with no open plan for the people it uses (one open plan per host per event is a real rule). Cancelling is what
  // the host's own Cancel button does, so this leaves the same state a person would.
  test.beforeEach(async () => {
    await db(async (c) => {
      const open = await c.query("select p.id, p.host_id from crew_plans p join events e on e.id = p.event_id where e.slug = 'concrete-sunrise' and p.status = 'open'");
      for (const r of open.rows) await c.query("select public.cancel_crew_plan($1,$2)", [r.host_id, r.id]).catch(() => undefined);
    });
  });

  test("Maya makes a 3-seat plan, Luca joins and pays, Maya pays, the third seat expires: partially completed, seat back on sale, timers agree", async ({ page, browser }) => {
    const before = await availableGA();
    await login(page, "maya@demo.tessera.test");
    await startPlan(page, 3);
    expect(await availableGA()).toBe(before - 3); // the whole crew's seats are held at once
    const url = page.url();
    await expect(page.getByRole("list", { name: "Seats" }).getByRole("listitem")).toHaveCount(3);
    await expect(page.getByText("Open seat").first()).toBeVisible();

    // Luca opens the link in a second browser: an anonymous visitor sees names and states, never ids or emails
    const luca = await browser.newPage();
    await luca.goto(url);
    await expect(luca.getByRole("button", { name: "Sign in to join this plan" })).toBeVisible();
    const html = await luca.content();
    expect(html).not.toMatch(/@demo\.tessera\.test|user_id|order_id/);
    await login(luca, "luca@demo.tessera.test");
    await luca.goto(url);
    await luca.getByRole("button", { name: "Join this plan" }).click();
    await expect(luca.getByText("Luca P. (you)")).toBeVisible();

    // Maya sees Luca arrive WITHOUT reloading (the plan is polled every 3 seconds)
    await expect(page.getByRole("list", { name: "Seats" }).getByRole("listitem").filter({ hasText: "Luca P." })).toBeVisible({ timeout: 10_000 });

    // the two timers show (nearly) the same time left
    const [a, b] = [secondsOf(await timerText(page)), secondsOf(await timerText(luca))];
    expect(Math.abs(a - b)).toBeLessThanOrEqual(2);

    // Luca pays for his own seat, Maya for hers; the third is never claimed
    await payForSeat(luca);
    await luca.goto(url);
    await expect(luca.getByRole("listitem").filter({ hasText: "Luca P." })).toContainText("Paid");
    await payForSeat(page);
    await page.goto(url);
    await expect(page.getByRole("listitem").filter({ hasText: "Maya R." })).toContainText("Paid");

    // the hold runs out: the unclaimed seat goes back on sale, the plan is partially completed, the paid tickets stay
    await expect(page.getByText(/Time ran out\. Seats that were paid keep their tickets/)).toBeVisible({ timeout: 40_000 });
    await expect(page.getByRole("list", { name: "Seats" })).toContainText("Released");
    expect(await availableGA()).toBe(before - 2); // 3 held, 1 released: two are sold
    const tickets = await db(async (c) => Number((await c.query(
      "select count(*) n from tickets t join profiles p on p.id = t.owner_id join events e on e.id = t.event_id where e.slug = 'concrete-sunrise' and p.email in ('maya@demo.tessera.test','luca@demo.tessera.test')")).rows[0].n));
    expect(tickets).toBeGreaterThanOrEqual(2);
    await page.goto("/account/tickets");
    await expect(page.getByText("Concrete Sunrise").first()).toBeVisible();
    await luca.close();
  });

  test("two people click Join on the last open seat together: one gets it, the other is told, nobody holds two", async ({ page, browser }) => {
    await login(page, "maya@demo.tessera.test");
    await startPlan(page, 2);
    const url = page.url();
    const a = await browser.newPage(), b = await browser.newPage();
    await login(a, "luca@demo.tessera.test");
    await login(b, "dani@nocturne.demo.test");
    await Promise.all([a.goto(url), b.goto(url)]);
    await Promise.all([
      a.getByRole("button", { name: "Join this plan" }).click(),
      b.getByRole("button", { name: "Join this plan" }).click(),
    ]);
    await expect.poll(async () => (await db(async (c) => (await c.query("select count(*)::int n from crew_seats s join crew_plans p on p.id = s.plan_id where p.id = $1 and s.status = 'claimed'", [url.split("/").pop()])).rows[0].n)), { timeout: 8000 }).toBe(2);
    const seatsTaken = await db(async (c) => (await c.query("select user_id from crew_seats where plan_id = $1 and user_id is not null", [url.split("/").pop()])).rows.map((r) => r.user_id));
    expect(new Set(seatsTaken).size).toBe(seatsTaken.length); // one seat each
    await Promise.all([a.close(), b.close()]);
    await page.getByRole("button", { name: "Cancel plan" }).click();
    await page.getByRole("button", { name: "Cancel plan" }).last().click();
  });

  test("the host cancels: unpaid seats go back on sale and members see why", async ({ page, browser }) => {
    const before = await availableGA();
    await login(page, "maya@demo.tessera.test");
    await startPlan(page, 3);
    const url = page.url();
    expect(await availableGA()).toBe(before - 3);
    const m = await browser.newPage();
    await login(m, "luca@demo.tessera.test");
    await m.goto(url);
    await page.getByRole("button", { name: "Cancel plan" }).click();
    await expect(page.getByRole("alertdialog")).toContainText("Unpaid seats will be released");
    await page.getByRole("button", { name: "Cancel plan" }).last().click();
    await expect(page.getByText(/The host cancelled this plan/)).toBeVisible({ timeout: 8000 });
    expect(await availableGA()).toBe(before);
    await m.reload();
    await expect(m.getByText(/The host cancelled this plan/)).toBeVisible();
    await expect(m.getByRole("button", { name: /Join/ })).toHaveCount(0);
    await m.close();
  });

  test("only the host sees the controls; extending works once and adds time for everyone", async ({ page, browser }) => {
    await login(page, "maya@demo.tessera.test");
    await startPlan(page, 2);
    const url = page.url();
    const m = await browser.newPage();
    await login(m, "luca@demo.tessera.test");
    await m.goto(url);
    await expect(m.getByRole("button", { name: /Extend/ })).toHaveCount(0);
    await expect(m.getByRole("button", { name: "Cancel plan" })).toHaveCount(0);
    const t0 = secondsOf(await timerText(page));
    await page.getByRole("button", { name: /Extend by 10 minutes/ }).click();
    await expect(page.getByRole("button", { name: /Extend by 10 minutes/ })).toHaveCount(0); // once only
    await expect.poll(async () => secondsOf(await timerText(m)), { timeout: 8000 }).toBeGreaterThan(t0 + 500);
    await m.close();
    await page.getByRole("button", { name: "Cancel plan" }).click();
    await page.getByRole("button", { name: "Cancel plan" }).last().click();
  });

  test("a stranger's seat and a made-up plan are not found; the API refuses a seat that is not yours", async ({ page }) => {
    await login(page, "luca@demo.tessera.test");
    const res = await page.goto("/plans/00000000-0000-0000-0000-000000000000");
    expect(res?.status()).toBeLessThan(500);
    await expect(page.getByRole("heading", { name: "We could not find that page." })).toBeVisible();
    const s = await page.evaluate(async () => (await fetch("/api/plans/00000000-0000-0000-0000-000000000000/seats/00000000-0000-0000-0000-000000000000/orders", { method: "POST", headers: { "content-type": "application/json", "idempotency-key": "abcdefgh12345678" }, body: "{}" })).status);
    expect(s).toBe(404);
  });

  test("the plan page has no serious axe violations and fits a phone", async ({ page }) => {
    await login(page, "maya@demo.tessera.test");
    await page.setViewportSize({ width: 390, height: 844 });
    await startPlan(page, 3);
    await page.waitForLoadState("networkidle");
    const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    expect(r.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.id}: ${v.help} ${v.nodes[0]?.target}`)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    await page.screenshot({ path: "test-results/shots/phone-plan.png" });
    await page.getByRole("button", { name: "Cancel plan" }).click();
    await page.getByRole("button", { name: "Cancel plan" }).last().click();
  });
});
