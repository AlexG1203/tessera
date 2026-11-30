import { expect, test, type Page } from "@playwright/test";

/** Should-have S4: referral links (the e2e server runs with FEATURE_REFERRAL=true). */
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
const sourceOfLatestOrder = async (email: string) => {
  const { Client } = await import("pg");
  const c = new Client({ connectionString: process.env.SUPABASE_DB_URL });
  await c.connect();
  try {
    return (await c.query("select o.source from orders o join profiles u on u.id = o.user_id where u.email = $1 order by o.created_at desc limit 1", [email])).rows[0]?.source ?? null;
  } finally { await c.end(); }
};
async function buyOne(page: Page, path: string) {
  await page.goto(path);
  await page.getByRole("button", { name: "Get tickets" }).click();
  await expect(page).toHaveURL(/checkout\?hold=/);
  await page.getByRole("textbox", { name: "Test card number" }).fill("4242 4242 4242 4242");
  await page.getByRole("button", { name: /^Pay/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "You're in." })).toBeVisible({ timeout: 20_000 });
}

test.describe("Referral links (S4)", () => {
  test("a visitor arriving with ?ref=newsletter and buying is counted under that channel, and Studio shows it", async ({ page, browser }) => {
    await login(page, "maya@demo.tessera.test");
    await buyOne(page, "/events/concrete-sunrise?ref=Newsletter");
    expect(await sourceOfLatestOrder("maya@demo.tessera.test")).toBe("newsletter");
    const cookies = await page.context().cookies();
    expect(cookies.find((c) => c.name === "tsr_ref")?.value).toBe("newsletter");

    const owner = await browser.newPage();
    await login(owner, "dani@nocturne.demo.test");
    await owner.goto("/studio/events");
    await owner.getByRole("link", { name: /Concrete Sunrise/ }).first().click();
    await expect(owner.getByRole("heading", { level: 2, name: "Where orders came from" })).toBeVisible();
    await expect(owner.getByRole("row", { name: /newsletter/ })).toContainText("1");
    await owner.close();
  });

  test("a bad ?ref= is ignored: no cookie, and the order is 'direct'; a forged source in the API body is dropped", async ({ page }) => {
    await login(page, "luca@demo.tessera.test");
    await page.context().clearCookies({ name: "tsr_ref" });
    await page.goto("/events/stage-left-comedy-night?ref=%3Cscript%3Ealert(1)%3C%2Fscript%3E");
    expect((await page.context().cookies()).find((c) => c.name === "tsr_ref")).toBeUndefined();
    await page.goto("/events/stage-left-comedy-night");
    await page.getByRole("button", { name: "Get tickets" }).click();
    await expect(page).toHaveURL(/checkout\?hold=/);
    const holdId = new URL(page.url()).searchParams.get("hold")!;
    // posting the platform's own label as a source is refused silently: it is stored as no source
    const res = await page.evaluate(async (h) => {
      const r = await fetch("/api/orders", { method: "POST", headers: { "content-type": "application/json", "idempotency-key": `forge-${Date.now()}-abcdef` }, body: JSON.stringify({ hold_id: h, source: "crew" }) });
      return r.status;
    }, holdId);
    expect([200, 201]).toContain(res);
    expect(await sourceOfLatestOrder("luca@demo.tessera.test")).toBeNull();
  });
});
