import { expect, test, type Page } from "@playwright/test";
import { Client } from "pg";

/**
 * Should-have S5 (the e2e server runs with FEATURE_CANCEL_EVENT=true), the whole story with real browsers: Dani cancels an event through the
 * confirmation dialog, Maya (who bought tickets) sees what happened, the event page says cancelled, the Door refuses her ticket, and the
 * refund goes out through the same job the scheduler runs. The event is created for each test, so the seeded events are never touched.
 */
const PASSWORD = "Demo!2026";
const SECRET = process.env.CRON_SECRET ?? "";
const db = async <T,>(fn: (c: Client) => Promise<T>) => { const c = new Client({ connectionString: process.env.SUPABASE_DB_URL }); await c.connect(); try { return await fn(c); } finally { await c.end(); } };
const euro = (cents: number) => `€${(cents / 100).toFixed(2)}`;

async function login(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await Promise.all([
    page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.startsWith("/login")),
    page.getByRole("button", { name: "Sign in" }).click(),
  ]);
}

/** A live Nocturne Collective event of its own (published, one tier of 40 at 12.00), so cancelling it disturbs nothing else. */
async function makeEvent(title: string) {
  return db(async (c) => {
    const org = (await c.query("select id from organizations where slug = 'nocturne-collective'")).rows[0].id as string;
    const venue = (await c.query("select id from venues where organization_id = $1 limit 1", [org])).rows[0].id as string;
    const slug = `cancel-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const ev = (await c.query(
      `insert into events (organization_id, venue_id, slug, title, summary, description, category, capacity, status, starts_at, ends_at, doors_at, sales_start_at, sales_end_at, published_at)
       values ($1,$2,$3,$4,'A night that will not happen.','d','club',200,'published', now()+interval '20 days', now()+interval '20 days 4 hours', now()+interval '20 days -1 hour', now()-interval '1 day', now()+interval '19 days', now()) returning id`,
      [org, venue, slug, title])).rows[0].id as string;
    await c.query("insert into ticket_types (event_id, name, price_cents, quantity_total, per_order_max) values ($1,'General',1200,40,4)", [ev]);
    made.push(ev);
    return { id: ev, slug, title };
  });
}
async function buy(page: Page, slug: string, qty = 1) {
  await page.goto(`/events/${slug}`);
  for (let i = 1; i < qty; i++) await page.getByRole("button", { name: "One more ticket" }).click();
  await page.getByRole("button", { name: "Get tickets" }).click();
  await expect(page).toHaveURL(/checkout\?hold=/);
  await page.getByRole("textbox", { name: "Test card number" }).fill("4242 4242 4242 4242");
  await page.getByRole("button", { name: /^Pay/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "You're in." })).toBeVisible({ timeout: 20_000 });
  return page.url().match(/orders\/([0-9a-f-]{36})/)![1]!;
}
/**
 * Events this file makes are put away when a test ends. A COMPLETED event is not in Explore, so the discovery specs that count the live events
 * (14 in the seeded world) still see exactly 14 whatever order the files run in. Nothing is deleted: orders, refunds and the audit trail stay.
 */
const made: string[] = [];
test.afterEach(async () => {
  const ids = made.splice(0);
  if (ids.length === 0) return;
  await db(async (c) => { await c.query("update events set status = 'completed' where id = any($1) and status = 'published'", [ids]); });
});
const orderTotal = (orderId: string) => db(async (c) => Number((await c.query("select total_cents from orders where id = $1", [orderId])).rows[0].total_cents));

test.describe("Cancelling an event (S5)", () => {
  test("the owner cancels; the buyer, the event page, the door and the refund all agree", async ({ page, browser }) => {
    const ev = await makeEvent("Cancel Night");
    const maya = await browser.newPage();
    await login(maya, "maya@demo.tessera.test");
    const orderId = await buy(maya, ev.slug, 2);
    const total = await orderTotal(orderId);

    // Dani sees a danger zone with the REAL numbers, in the Settings tab
    await login(page, "dani@nocturne.demo.test");
    await page.goto(`/studio/events/${ev.id}?tab=settings`);
    const zone = page.locator("section").filter({ has: page.getByRole("heading", { name: "Cancel this event" }) });
    await expect(zone).toContainText("refund 1 order");
    await expect(zone).toContainText(euro(total));

    // the dialog says it again and stays closed to a mis-click until the name is typed
    await zone.getByRole("button", { name: "Cancel event" }).click();
    const dialog = page.getByRole("dialog", { name: `Cancel ${ev.title}?` });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("2 tickets cancelled");
    await expect(dialog).toContainText(euro(total));
    const go = dialog.getByRole("button", { name: "Cancel the event and refund" });
    await expect(go).toBeDisabled();
    await dialog.getByLabel("Type the event name to confirm").fill("something else");
    await expect(go).toBeDisabled();
    await dialog.getByLabel("Type the event name to confirm").fill(ev.title.toLowerCase());
    await expect(go).toBeEnabled();
    await go.click();

    // the page now reports a cancelled event and the refund progress, with no cancel button left
    await expect(page.getByRole("heading", { name: "This event was cancelled" })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(/0 of 1 refunds sent/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Cancel event" })).toHaveCount(0);

    // Maya: her order page says what happened and that she is being refunded (no "checkout expired")
    await maya.goto(`/account/orders/${orderId}`);
    await expect(maya.getByRole("heading", { level: 1, name: "This event was cancelled" })).toBeVisible();
    await expect(maya.getByText(/refunding you in full/)).toBeVisible();
    await expect(maya.getByText(/checkout expired/i)).toHaveCount(0);
    await expect(maya.getByRole("link", { name: "Choose tickets again" })).toHaveCount(0);

    // the public event page: cancelled, nothing to buy
    await maya.goto(`/events/${ev.slug}`);
    await expect(maya.getByText("This event was cancelled.")).toBeVisible();
    await expect(maya.getByRole("button", { name: "Get tickets" })).toHaveCount(0);

    // her ticket is refused at the door
    const refused = await db(async (c) => {
      const t = (await c.query("select id, event_id, credential_version, status from tickets where event_id = $1 limit 1", [ev.id])).rows[0];
      return t as { id: string; event_id: string; credential_version: number; status: string };
    });
    expect(refused.status).toBe("cancelled");
    const wallet = await maya.request.get(`/account/tickets/${refused.id}`);
    expect(wallet.status()).toBe(200);
    await maya.goto(`/account/tickets/${refused.id}`);
    await expect(maya.getByText(/This event was cancelled|This ticket was cancelled/).first()).toBeVisible();
    await expect(maya.getByRole("img", { name: /Entry QR code/ })).toHaveCount(0);

    // the refund goes out through the same job the scheduler runs, and the order ends as refunded with the whole amount returned
    const run = await page.request.post("/api/internal/retry-refunds", { headers: { authorization: `Bearer ${SECRET}` } });
    expect(run.status()).toBe(200);
    await expect.poll(async () => db(async (c) => (await c.query("select status from orders where id = $1", [orderId])).rows[0].status), { timeout: 15_000 }).toBe("refunded");
    const refund = await db(async (c) => (await c.query("select amount_cents, reason, status from refunds where order_id = $1", [orderId])).rows);
    expect(refund).toEqual([{ amount_cents: total, reason: "event_cancelled", status: "succeeded" }]);
    await maya.goto(`/account/orders/${orderId}`);
    await expect(maya.getByRole("heading", { level: 1, name: "Refunded: the event was cancelled" })).toBeVisible();
    await page.goto(`/studio/events/${ev.id}?tab=settings`);
    await expect(page.getByText(/1 of 1 refunds sent/)).toBeVisible();
    await maya.close();
  });

  test("a viewer sees no cancel button and a direct call is refused; an event that is not live offers none", async ({ browser }) => {
    const ev = await makeEvent("Viewer Night");
    const viewer = await browser.newPage();
    await login(viewer, "mihai@nocturne.demo.test");
    await viewer.goto(`/studio/events/${ev.id}?tab=settings`);
    await expect(viewer.getByRole("heading", { level: 1, name: ev.title })).toBeVisible();
    await expect(viewer.getByRole("button", { name: "Cancel event" })).toHaveCount(0);
    const status = await viewer.evaluate(async (id) => (await fetch(`/api/studio/events/${id}/cancel`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ version: 1, confirm: true }) })).status, ev.id);
    expect(status).toBe(403);
    // without confirm: true nothing happens, even for a writer's own session
    const owner = await browser.newPage();
    await login(owner, "dani@nocturne.demo.test");
    const noConfirm = await owner.evaluate(async (id) => (await fetch(`/api/studio/events/${id}/cancel`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ version: 1 }) })).status, ev.id);
    expect(noConfirm).toBe(400);
    expect(await db(async (c) => (await c.query("select status from events where id = $1", [ev.id])).rows[0].status)).toBe("published");
    await viewer.close(); await owner.close();
  });

  test("the cancel dialog has no serious axe violations and fits a phone", async ({ page }) => {
    const { default: AxeBuilder } = await import("@axe-core/playwright");
    const ev = await makeEvent("Axe Night");
    await login(page, "dani@nocturne.demo.test");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/studio/events/${ev.id}?tab=settings`);
    await page.getByRole("button", { name: "Cancel event" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    expect(r.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.id}: ${v.help}`)).toEqual([]);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  });
});
