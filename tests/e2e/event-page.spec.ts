import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const PASSWORD = "Demo!2026";

async function login(page: Page, email: string, next?: string) {
  await page.goto(next ? `/login?next=${encodeURIComponent(next)}` : "/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await Promise.all([
    page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.startsWith("/login")),
    page.getByRole("button", { name: "Sign in" }).click(),
  ]);
}

/** Give back whatever the signed-in user is holding, so one test's hold never changes another test's availability. */
async function releaseHold(page: Page, holdId: string) {
  await page.evaluate(async (id) => { await fetch(`/api/holds/${id}`, { method: "DELETE" }); }, holdId);
}

const holdIdFrom = (url: string) => new URL(url).searchParams.get("hold") ?? "";

test.describe("Event page (F2)", () => {
  test("shows the title, when and where, lineup with the headliner first, and honest all-in prices", async ({ page }) => {
    await page.goto("/events/nocturne-warehouse-07");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Nocturne: Warehouse 07");
    await expect(page.getByText(/^Doors \d{2}:\d{2}$/)).toBeVisible();
    await expect(page.getByRole("heading", { name: "Lineup" })).toBeVisible();
    await expect(page.locator("#lineup + ul li").first()).toContainText("Mira Voss");
    const picker = page.getByRole("region", { name: "Tickets" });
    await expect(picker).toContainText("€29.52");
    await expect(picker).toContainText("Prices include all fees");
  });

  test("a sold-out tier is visible, disabled and says why; the buyable tier is preselected", async ({ page }) => {
    await page.goto("/events/nocturne-warehouse-07");
    const early = page.getByRole("radio", { name: /Early Bird/ });
    await expect(early).toBeDisabled();
    await expect(page.getByText("Sold out").first()).toBeVisible();
    await expect(page.getByRole("radio", { name: /General Admission/ })).toBeChecked();
  });

  test("an event that is sold out entirely says so and offers no buy button", async ({ page }) => {
    await page.goto("/events/lowlight");
    await expect(page.getByText("This event is sold out.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Get tickets" })).toHaveCount(0);
  });

  test("a completed event reads as ended with no buy button", async ({ page }) => {
    await page.goto("/events/autumn-lights");
    await expect(page.getByText("This event has ended.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Get tickets" })).toHaveCount(0);
  });

  test("a malformed slug is a real 404 (the proxy rejects it before the page streams)", async ({ page }) => {
    for (const slug of ["Bad%20Slug", "..%2F..%2Fetc", "%E0%A4%A", "UPPER", "a--b", "x".repeat(130)]) {
      const res = await page.goto(`/events/${slug}`);
      expect(res?.status(), slug).toBe(404);
      await expect(page.getByRole("heading", { name: "We could not find that page." })).toBeVisible();
    }
  });

  test("a well-formed slug that matches no event shows the not-found page and is marked noindex", async ({ page }) => {
    // With Cache Components the page streams first, so the status stays 200 here (documented Next behaviour); noindex keeps it out of search.
    await page.goto("/events/does-not-exist");
    await expect(page.getByRole("heading", { name: "We could not find that page." })).toBeVisible();
    await expect(page.getByRole("link", { name: "Explore events" })).toBeVisible();
    await expect(page.locator('head meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  });

  test("the quantity stepper respects the per-order limit and the total updates", async ({ page }) => {
    await page.goto("/events/nocturne-warehouse-07");
    const picker = page.getByRole("region", { name: "Tickets" });
    const more = picker.getByRole("button", { name: "One more ticket" });
    const fewer = picker.getByRole("button", { name: "One fewer ticket" });
    await expect(fewer).toBeDisabled();
    await more.click();
    await more.click();
    await expect(picker.getByRole("status").first()).toBeDefined();
    await expect(picker).toContainText("3 × General Admission");
    await expect(picker).toContainText("€88.56"); // 3 x 29.52
    for (let i = 0; i < 12; i++) if (await more.isEnabled()) await more.click();
    await expect(more).toBeDisabled();
    await expect(picker).toContainText(/Up to \d+ per order/);
  });

  test("on a phone, a visible link jumps straight to the tickets; on desktop it is hidden", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/events/nocturne-warehouse-07");
    await page.getByRole("link", { name: "Jump to tickets" }).click();
    await expect(page).toHaveURL(/#tickets/);
    await expect(page.getByRole("button", { name: "Get tickets" })).toBeInViewport();
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(page.getByRole("link", { name: "Jump to tickets" })).toBeHidden();
  });

  test("the selection lives in the URL and survives a reload", async ({ page }) => {
    await page.goto("/events/nocturne-warehouse-07");
    await page.getByRole("button", { name: "One more ticket" }).click();
    await expect(page).toHaveURL(/qty=2/);
    await page.reload();
    await expect(page.getByRole("region", { name: "Tickets" })).toContainText("2 × General Admission");
  });

  test("garbage in ?tier and ?qty falls back to a sane selection, never an error", async ({ page }) => {
    const res = await page.goto("/events/nocturne-warehouse-07?tier=zzz&qty=9999");
    expect(res?.status()).toBe(200);
    await expect(page.getByRole("radio", { name: /General Admission/ })).toBeChecked();
    await expect(page.getByRole("region", { name: "Tickets" })).toContainText(/1 × General Admission/);
  });
});

test.describe("Getting tickets (F3 start)", () => {
  test("signed out: Get tickets sends you to sign in, then BACK to the same event with your choice kept", async ({ page }) => {
    await page.goto("/events/nocturne-warehouse-07");
    await page.getByRole("button", { name: "One more ticket" }).click();
    await page.getByRole("button", { name: "Get tickets" }).click();
    await expect(page).toHaveURL(/\/login\?next=/);

    await page.getByLabel("Email").fill("maya@demo.tessera.test");
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/events\/nocturne-warehouse-07\?tier=.+&qty=2/);
    await expect(page.getByRole("region", { name: "Tickets" })).toContainText("2 × General Admission");
  });

  test("signed in: Get tickets creates a hold and moves to checkout", async ({ page }) => {
    await login(page, "luca@demo.tessera.test");
    await page.goto("/events/nocturne-warehouse-07");
    await page.getByRole("button", { name: "Get tickets" }).click();
    await expect(page).toHaveURL(/\/events\/nocturne-warehouse-07\/checkout\?hold=[0-9a-f-]{36}/);
    await releaseHold(page, holdIdFrom(page.url()));
  });

  test("holding is a real reservation: availability drops while held and returns when released", async ({ page }) => {
    await login(page, "luca@demo.tessera.test");
    await page.goto("/events/nocturne-warehouse-07");
    const left = async () => {
      const t = await page.getByRole("radio", { name: /General Admission/ }).locator("xpath=ancestor::label").innerText();
      return /Only (\d+) left/.exec(t)?.[1];
    };
    expect(await left()).toBeUndefined(); // 60 left is shown plainly ("60 left"), with no urgent "Only N left" wording yet
    const res = await page.evaluate(async () => {
      const tier = new URL(location.href).searchParams.get("tier");
      const r = await fetch("/api/holds", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ticket_type_id: tier, quantity: 8 }) });
      return { status: r.status, body: await r.json() };
    });
    expect(res.status).toBe(201);
    expect(res.body.available_after).toBe(52);
    await releaseHold(page, res.body.hold_id);
  });
});

test.describe("Hold API", () => {
  test("is closed to signed-out callers (401) and rejects a hand-built body (400)", async ({ page }) => {
    await page.goto("/events/nocturne-warehouse-07");
    const anon = await page.evaluate(async () => {
      const r = await fetch("/api/holds", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ticket_type_id: "00000000-0000-0000-0000-000000000000", quantity: 1 }) });
      return r.status;
    });
    expect(anon).toBe(401);

    await login(page, "luca@demo.tessera.test");
    await page.goto("/events/nocturne-warehouse-07");
    const probe = (body: unknown) =>
      page.evaluate(async (b) => {
        const r = await fetch("/api/holds", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) });
        return { status: r.status, body: await r.json() };
      }, body);
    expect((await probe({ ticket_type_id: "not-a-uuid", quantity: 1 })).status).toBe(400);
    expect((await probe({ ticket_type_id: "00000000-0000-0000-0000-000000000000", quantity: 0 })).status).toBe(400);
    // a price or a user id cannot be smuggled in: the schema is strict
    const smuggled = await probe({ ticket_type_id: "00000000-0000-0000-0000-000000000000", quantity: 1, price_cents: 1, user_id: "x" });
    expect(smuggled.status).toBe(400);
    // an unknown tier is a clean 404, not a 500
    expect((await probe({ ticket_type_id: "00000000-0000-0000-0000-000000000000", quantity: 1 })).status).toBe(404);
  });
});

test.describe("Event page: accessibility and responsiveness", () => {
  for (const path of ["/events/nocturne-warehouse-07", "/events/lowlight", "/events/founders-summit-ro"]) {
    test(`${path} has no serious or critical axe violations`, async ({ page }) => {
      await page.goto(path);
      await page.waitForLoadState("networkidle");
      const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
      const bad = r.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
      expect(bad.map((v) => `${v.id}: ${v.help} (${v.nodes.length}) ${v.nodes[0]?.target}`)).toEqual([]);
    });
  }

  for (const [name, width, height] of [["phone", 390, 844], ["tablet", 768, 1024], ["desktop", 1280, 800]] as const) {
    test(`no horizontal scroll and a screenshot at ${name} (${width}px)`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.goto("/events/nocturne-warehouse-07");
      await page.waitForLoadState("networkidle");
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, `overflows horizontally by ${overflow}px`).toBeLessThanOrEqual(0);
      await page.screenshot({ path: `test-results/shots/${name}-event.png`, fullPage: false });
    });
  }

  test("the whole purchase start works by keyboard alone", async ({ page }) => {
    await login(page, "luca@demo.tessera.test");
    await page.goto("/events/nocturne-warehouse-07");
    await page.getByRole("button", { name: "One more ticket" }).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("region", { name: "Tickets" })).toContainText("2 × General Admission");
    await page.getByRole("button", { name: "Get tickets" }).focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/checkout\?hold=/);
    await releaseHold(page, holdIdFrom(page.url()));
  });
});
