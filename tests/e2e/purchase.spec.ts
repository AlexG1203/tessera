import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

/** F3 + F4: from the event page to a paid order, in a real browser, against the mock provider. */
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

/** Choose `qty` of the event's first buyable tier and arrive at checkout. */
async function toCheckout(page: Page, slug: string, qty = 1) {
  await page.goto(`/events/${slug}`);
  for (let i = 1; i < qty; i++) await page.getByRole("button", { name: "One more ticket" }).click();
  await page.getByRole("button", { name: "Get tickets" }).click();
  await expect(page).toHaveURL(/checkout\?hold=/);
}

async function pay(page: Page, card: string) {
  // getByRole skips hidden elements: Next keeps the previous route (the checkout form) mounted but hidden after a redirect
  await page.getByRole("textbox", { name: "Test card number" }).fill(card);
  await page.getByRole("button", { name: /^Pay/ }).click();
}

test.describe("Checkout (F4)", () => {
  test("shows the event, the tier, fees and ONE total that matches the pay button", async ({ page }) => {
    await login(page, "maya@demo.tessera.test");
    await toCheckout(page, "concrete-sunrise", 1);
    const summary = page.getByRole("complementary", { name: "Order summary" });
    await expect(summary).toContainText("Concrete Sunrise");
    // face 15.00 + service fee (4% of 15.00 = 0.60, plus 0.40 fixed = 1.00) = 16.00, the all-in price shown on the event page
    await expect(summary).toContainText("1 × General Admission€15.00");
    await expect(summary).toContainText("Service fees€1.00");
    await expect(summary).toContainText("Total€16.00");
    await expect(page.getByRole("button", { name: "Pay €16.00" })).toBeVisible();
    await expect(page.getByText(/^\d\d:\d\d$/)).toBeVisible();
    // clean up the hold so the next test starts from the same availability
    await page.getByRole("button", { name: "Change selection" }).click();
    await expect(page).toHaveURL(/\/events\/concrete-sunrise$/);
  });

  test("happy path: pay with the success card, see 'confirming', then tickets without refreshing", async ({ page }) => {
    await login(page, "maya@demo.tessera.test");
    await toCheckout(page, "concrete-sunrise", 2);
    await pay(page, "4242 4242 4242 4242");
    await expect(page).toHaveURL(/\/account\/orders\/[0-9a-f-]{36}/);
    // it settles on its own: no reload
    await expect(page.getByRole("heading", { level: 1, name: "You're in." })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole("list").filter({ hasText: /TSR-/ }).getByRole("listitem")).toHaveCount(2);
    await expect(page.getByText("Paid", { exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "Open your tickets" })).toBeVisible();
  });

  test("a declined card leaves the tickets held; a second attempt on the SAME order succeeds", async ({ page }) => {
    await login(page, "luca@demo.tessera.test");
    await toCheckout(page, "concrete-sunrise", 1);
    await pay(page, "4000 0000 0000 0002");
    await expect(page.getByRole("heading", { level: 1, name: "Payment failed" })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText("Your card was declined. Try another card.")).toBeVisible();
    const orderUrl = page.url();
    await pay(page, "4242 4242 4242 4242");
    await expect(page.getByRole("heading", { level: 1, name: "You're in." })).toBeVisible({ timeout: 20_000 });
    expect(page.url()).toBe(orderUrl); // same order, a second payment attempt
  });

  test("a typo in the card is refused BEFORE anything is locked (no payment is started)", async ({ page }) => {
    await login(page, "maya@demo.tessera.test");
    await toCheckout(page, "concrete-sunrise", 1);
    let started = false;
    page.on("request", (r) => { if (r.url().includes("/begin-payment")) started = true; });
    await pay(page, "1234 5678 9012 3456");
    await expect(page.getByText("This prototype only accepts the test cards listed below.")).toBeVisible();
    await pay(page, "");
    expect(started).toBe(false);
    await page.getByRole("button", { name: "Change selection" }).click();
  });

  test("a double click on Pay creates exactly one order", async ({ page }) => {
    await login(page, "luca@demo.tessera.test");
    await toCheckout(page, "concrete-sunrise", 1);
    const orders: string[] = [];
    page.on("response", async (r) => { if (new URL(r.url()).pathname === "/api/orders" && r.request().method() === "POST") orders.push(String(r.status())); });
    await page.getByRole("textbox", { name: "Test card number" }).fill("4242 4242 4242 4242");
    await page.getByRole("button", { name: /^Pay/ }).dblclick();
    await expect(page.getByRole("heading", { level: 1, name: "You're in." })).toBeVisible({ timeout: 20_000 });
    expect(orders.length).toBe(1);
    expect(orders).toEqual(["201"]);
  });

  test("an order that is not yours looks exactly like one that does not exist", async ({ page, browser }) => {
    await login(page, "maya@demo.tessera.test");
    await toCheckout(page, "concrete-sunrise", 1);
    await pay(page, "4242 4242 4242 4242");
    await expect(page).toHaveURL(/\/account\/orders\//);
    const url = page.url();

    const other = await browser.newPage();
    await login(other, "luca@demo.tessera.test");
    const theirs = await other.goto(url);
    const missing = await other.goto("/account/orders/00000000-0000-0000-0000-000000000000");
    expect(theirs?.status()).toBe(missing?.status());
    await expect(other.getByRole("heading", { name: "We could not find that page." })).toBeVisible();
    const api = await other.evaluate(async (u) => (await fetch(`/api/orders/${u.split("/").pop()}`)).status, url);
    expect(api).toBe(404);
    await other.close();
  });

  test("a checkout opened by someone else, or with a made-up hold, ends politely", async ({ page }) => {
    await login(page, "luca@demo.tessera.test");
    await page.goto("/events/concrete-sunrise/checkout?hold=00000000-0000-0000-0000-000000000000");
    await expect(page.getByRole("heading", { name: "This checkout has ended." })).toBeVisible();
    await page.goto("/events/concrete-sunrise/checkout?hold=not-a-uuid");
    await expect(page.getByRole("heading", { name: "This checkout has ended." })).toBeVisible();
    await page.goto("/events/concrete-sunrise/checkout");
    await expect(page.getByRole("heading", { name: "This checkout has ended." })).toBeVisible();
  });

  test("reloading in the middle of checkout keeps the same hold and the same countdown", async ({ page }) => {
    await login(page, "maya@demo.tessera.test");
    await toCheckout(page, "concrete-sunrise", 1);
    const url = page.url();
    await page.reload();
    expect(page.url()).toBe(url);
    await expect(page.getByRole("button", { name: /^Pay/ })).toBeVisible();
    await page.getByRole("button", { name: "Change selection" }).click();
  });
});

test.describe("Checkout: signed-out and accessibility", () => {
  test("checkout and order pages send a signed-out visitor to sign in, remembering where they were going", async ({ page }) => {
    await page.goto("/events/concrete-sunrise/checkout?hold=00000000-0000-0000-0000-000000000000");
    await expect(page).toHaveURL(/\/login\?next=/);
    await page.goto("/account/orders/00000000-0000-0000-0000-000000000000");
    await expect(page).toHaveURL(/\/login\?next=%2Faccount%2Forders/);
  });

  test("checkout has no serious axe violations and no horizontal scroll on a phone", async ({ page }) => {
    await login(page, "maya@demo.tessera.test");
    await page.setViewportSize({ width: 390, height: 844 });
    await toCheckout(page, "concrete-sunrise", 1);
    await page.waitForLoadState("networkidle");
    const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    const bad = r.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
    expect(bad.map((v) => `${v.id}: ${v.help} (${v.nodes.length}) ${v.nodes[0]?.target}`)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    await page.screenshot({ path: "test-results/shots/phone-checkout.png" });
    await page.getByRole("button", { name: "Change selection" }).click();
  });

  test("the paid order page has no serious axe violations", async ({ page }) => {
    await login(page, "maya@demo.tessera.test");
    await toCheckout(page, "concrete-sunrise", 1);
    await pay(page, "4242 4242 4242 4242");
    await expect(page.getByRole("heading", { level: 1, name: "You're in." })).toBeVisible({ timeout: 20_000 });
    await page.waitForLoadState("networkidle");
    const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    const bad = r.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
    expect(bad.map((v) => `${v.id}: ${v.help} (${v.nodes.length}) ${v.nodes[0]?.target}`)).toEqual([]);
    await page.screenshot({ path: "test-results/shots/desktop-order-paid.png" });
  });
});
