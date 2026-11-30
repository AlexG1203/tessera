import { expect, test, type Page } from "@playwright/test";

/** Should-have S1: promo codes, end to end (the e2e server runs with FEATURE_PROMO=true). STAGE10 is 10% off Stage Left Comedy Night (General 14.00). */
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
async function toCheckout(page: Page) {
  await page.goto("/events/stage-left-comedy-night");
  await page.getByRole("button", { name: "Get tickets" }).click();
  await expect(page).toHaveURL(/checkout\?hold=/);
}

test.describe("Promo codes (S1)", () => {
  test("a buyer applies STAGE10: the discount and the new total show, the order is charged the discounted total, and a use is counted", async ({ page }) => {
    await login(page, "luca@demo.tessera.test");
    await toCheckout(page);
    // 14.00 face + fee (4% + 0.40 = 0.96) = 14.96; 10% of the ticket price (1.40) comes off; the fee is not discounted
    await expect(page.getByRole("button", { name: "Pay €14.96" })).toBeVisible();
    await page.getByLabel("Promo code").fill("stage10");
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Code stage10" })).toContainText("€1.40 off");
    await expect(page.getByRole("button", { name: "Pay €13.56" })).toBeVisible();
    await page.getByRole("textbox", { name: "Test card number" }).fill("4242 4242 4242 4242");
    await page.getByRole("button", { name: /^Pay/ }).click();
    await expect(page.getByRole("heading", { level: 1, name: "You're in." })).toBeVisible({ timeout: 20_000 });

    const { Client } = await import("pg");
    const c = new Client({ connectionString: process.env.SUPABASE_DB_URL });
    await c.connect();
    try {
      const o = (await c.query(`select o.subtotal_cents, o.fee_cents, o.discount_cents, o.total_cents, p.amount_cents, pc.used_count
        from orders o join payments p on p.order_id = o.id join promo_codes pc on pc.id = o.promo_code_id
        join profiles u on u.id = o.user_id where u.email = 'luca@demo.tessera.test' and o.created_at > now() - interval '5 minutes' order by o.created_at desc limit 1`)).rows[0];
      expect(o).toMatchObject({ subtotal_cents: 1400, fee_cents: 96, discount_cents: 140, total_cents: 1356, amount_cents: 1356 });
      expect(Number(o.used_count)).toBeGreaterThanOrEqual(1);
    } finally { await c.end(); }
  });

  test("a wrong code says why and changes nothing; removing an applied code puts the full total back", async ({ page }) => {
    await login(page, "maya@demo.tessera.test");
    await toCheckout(page);
    await page.getByLabel("Promo code").fill("NOPE");
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(page.getByText("We do not know that code for this event.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Pay €14.96" })).toBeVisible();
    await page.getByLabel("Promo code").fill("STAGE10");
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(page.getByRole("button", { name: "Pay €13.56" })).toBeVisible();
    await page.getByRole("button", { name: "Remove" }).click();
    await expect(page.getByRole("button", { name: "Pay €14.96" })).toBeVisible();
    await page.getByRole("button", { name: "Change selection" }).click();
    await expect(page).toHaveURL(/\/events\/stage-left-comedy-night/);
  });

  test("the preview cannot be used on someone else's hold, and the order route ignores an amount in the body", async ({ page, browser }) => {
    await login(page, "maya@demo.tessera.test");
    await toCheckout(page);
    const holdId = new URL(page.url()).searchParams.get("hold")!;
    const other = await browser.newPage();
    await login(other, "luca@demo.tessera.test");
    const status = await other.evaluate(async (h) => (await fetch("/api/promo/preview", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ hold_id: h, code: "STAGE10" }) })).status, holdId);
    expect(status).toBe(404);
    const smuggled = await page.evaluate(async (h) => (await fetch("/api/orders", { method: "POST", headers: { "content-type": "application/json", "idempotency-key": "smuggle-12345678" }, body: JSON.stringify({ hold_id: h, promo: "STAGE10", discount_cents: 99999, total_cents: 1 }) })).status, holdId);
    expect(smuggled).toBe(400);
    await other.close();
    await page.getByRole("button", { name: "Change selection" }).click();
  });

  test("an organizer adds a code in Studio; a viewer sees the list but cannot add", async ({ page, browser }) => {
    await login(page, "dani@nocturne.demo.test");
    await page.goto("/studio/events");
    await page.getByRole("link", { name: /Nocturne: Warehouse 07/ }).first().click();
    await page.getByRole("link", { name: "Promo codes" }).click();
    await expect(page.getByRole("heading", { level: 2, name: "Promo codes" })).toBeVisible();
    await page.getByLabel("New promo code").fill("FRIENDS15");
    await page.getByLabel("Percent", { exact: true }).fill("15");
    await page.getByLabel("Limit (optional)").fill("5");
    await page.getByRole("button", { name: "Add code" }).click();
    await expect(page.getByRole("cell", { name: "FRIENDS15", exact: true })).toBeVisible();
    await expect(page.getByRole("row", { name: /FRIENDS15/ })).toContainText("15% off");
    await expect(page.getByRole("row", { name: /FRIENDS15/ })).toContainText("0 of 5");
    await page.getByRole("switch", { name: "FRIENDS15 active" }).click();
    await expect(page.getByRole("switch", { name: "FRIENDS15 active" })).toHaveText("Off");
    // the same code twice is refused
    await page.getByLabel("New promo code").fill("friends15");
    await page.getByRole("button", { name: "Add code" }).click();
    await expect(page.getByText("That code already exists for this event.")).toBeVisible();

    const viewer = await browser.newPage();
    await login(viewer, "mihai@nocturne.demo.test");
    await viewer.goto(page.url());
    await expect(viewer.getByRole("cell", { name: "FRIENDS15", exact: true })).toBeVisible();
    await expect(viewer.getByRole("button", { name: "Add code" })).toHaveCount(0);
    await expect(viewer.getByText(/View only: you cannot change promo codes/)).toBeVisible();
    await viewer.close();
  });
});
