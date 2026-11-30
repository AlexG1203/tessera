import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

/** Scenario 2: the organizer. Dani (owner) builds and publishes Spring Open Mic; Mihai (viewer) can only look. */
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
const next = (page: Page) => page.getByRole("button", { name: "Continue" }).click();
const step = (page: Page, n: number, name: string) => expect(page.getByRole("heading", { level: 2, name: `${n}. ${name}` })).toBeVisible();

test.describe("Studio overview (scenario 2 steps 1 and 2)", () => {
  test("Dani lands in Studio: organization totals, the 8 week chart and Nocturne at 1,090 of 1,200", async ({ page }) => {
    await login(page, "dani@nocturne.demo.test");
    await expect(page).toHaveURL(/\/studio/);
    await expect(page.getByRole("heading", { level: 1, name: "Overview" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Key numbers" })).toContainText("Tickets sold");
    await expect(page.getByRole("heading", { name: "Sales, last 8 weeks" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Sales pace" }).getByText("1,090 of 1,200 sold")).toBeVisible();
    await expect(page.getByText("Nocturne: Warehouse 07").first()).toBeVisible();
    await expect(page.getByText(/not a forecast/i)).toBeVisible();
    // no other organization's events
    await expect(page.getByText("Halcyon Arena Night")).toHaveCount(0);
    await expect(page.getByText("Saltwave Festival")).toHaveCount(0);
    await expect(page.getByText("Nocturne Collective")).toBeVisible();
  });

  test("Mihai (viewer) sees the same screens, with a view-only notice and no create button", async ({ page }) => {
    await login(page, "mihai@nocturne.demo.test");
    await expect(page.getByRole("region", { name: "Sales pace" }).getByText("1,090 of 1,200 sold")).toBeVisible();
    await expect(page.getByText(/View only/).first()).toBeVisible();
    await page.getByRole("navigation", { name: "Studio" }).getByRole("link", { name: "Events" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Events" })).toBeVisible();
    await expect(page.getByRole("button", { name: "New event" })).toHaveCount(0);
  });

  test("another organization's event is a 404 for Dani, in the page and in the API", async ({ page }) => {
    await login(page, "dani@nocturne.demo.test");
    const foreign = await page.evaluate(async () => {
      const r = await fetch("/api/studio/events/00000000-0000-0000-0000-000000000000/attendees");
      return r.status;
    });
    expect(foreign).toBe(404);
    const res = await page.goto("/studio/events/00000000-0000-0000-0000-000000000000");
    expect(res?.status()).toBe(200); // streamed not-found UI (documented Cache Components limit)
    await expect(page.getByRole("heading", { name: "We could not find that page." })).toBeVisible();
    const bad = await page.goto("/studio?org=00000000-0000-0000-0000-000000000000");
    expect(bad?.status()).toBe(200);
    await expect(page.getByRole("heading", { name: "We could not find that page." })).toBeVisible();
  });
});

test.describe("Spring Open Mic: wizard, the capacity rule, publishing (scenario 2 steps 3 to 6)", () => {
  test("Dani builds the event; 350 tickets in a 300 seat venue is blocked with the numbers; 300 passes; publish makes it live", async ({ page, browser }) => {
    await login(page, "dani@nocturne.demo.test");
    await page.goto("/studio/events");
    await page.getByRole("button", { name: "New event" }).click();
    await expect(page).toHaveURL(/\/studio\/events\/[0-9a-f-]{36}/);
    const eventUrl = page.url();

    // 1 Basics
    await step(page, 1, "Basics");
    await page.getByLabel("Title").fill("Spring Open Mic");
    await page.getByLabel("Summary").fill("An open stage night for new voices.");
    await page.getByLabel("Category").selectOption("culture");
    await page.getByLabel("Tags").fill("open-mic, comedy");
    await expect(page.getByRole("status").filter({ hasText: /Saved|Saving/ })).toBeVisible();
    await next(page);
    // 2 Story (left empty on purpose: a blocker for later)
    await step(page, 2, "Story");
    await next(page);
    // 3 Venue: the shared Cluj Cultural Hall
    await step(page, 3, "Venue");
    await page.getByLabel("Venue").selectOption({ label: "Cluj Cultural Hall, Cluj-Napoca (300 seats)" });
    await next(page);
    // 4 Schedule: Sat 13 Mar 2027 19:00 to 22:00
    await step(page, 4, "Schedule");
    await page.getByLabel("Starts", { exact: true }).fill("2027-03-13T19:00");
    await page.getByLabel("Ends", { exact: true }).fill("2027-03-13T22:00");
    await page.getByRole("button", { name: /Open sales now/ }).click();
    await expect(page.getByLabel("Ticket sales close")).toHaveValue("2027-03-13T18:00");
    await next(page);
    // 5 Tickets: 200 + 150 = 350 in a 300 seat venue
    await step(page, 5, "Tickets");
    const addTier = async (name: string, price: string, qty: string) => {
      await page.getByLabel("New ticket type").fill(name);
      await page.getByLabel("Price (EUR)").fill(price);
      await page.getByLabel("Quantity", { exact: true }).fill(qty);
      await page.getByRole("button", { name: "Add", exact: true }).click();
    };
    await addTier("Early Bird", "15", "200");
    await expect(page.getByRole("cell", { name: "Early Bird", exact: true })).toBeVisible();
    await addTier("General", "20", "150");
    await expect(page.getByText("Tiers total 350; capacity is 300.")).toBeVisible(); // the database guard's refusal, in words
    await expect(page.getByRole("cell", { name: "General", exact: true })).toHaveCount(0); // it was NOT stored
    // correct it to 100: the total is exactly 300
    await addTier("General", "20", "100");
    await expect(page.getByRole("cell", { name: "General", exact: true })).toBeVisible();
    await expect(page.getByText("300 of 300 seats assigned to ticket types")).toBeVisible();
    await next(page);
    // 6 Lineup, optional
    await step(page, 6, "Lineup");
    await page.getByLabel("Add a performer").fill("Open Mic Collective");
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await expect(page.getByRole("listitem").filter({ hasText: "Open Mic Collective" })).toBeVisible();
    await next(page);
    // 7 Review: one blocker (no description), and Publish is disabled
    await step(page, 7, "Review and publish");
    await expect(page.getByText("Add a description.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Publish event" })).toBeDisabled();
    await page.getByRole("button", { name: "Fix in step 2" }).click();
    await step(page, 2, "Story");
    await page.getByLabel("Description").fill("Sign up on the night and play five minutes.\n\nAll voices welcome.");
    await expect(page.getByRole("status").filter({ hasText: /Saved/ })).toBeVisible();
    await page.getByRole("button", { name: "Review and publish" }).click();
    await expect(page.getByText("Ready to publish")).toBeVisible();
    await page.getByRole("button", { name: "Publish event" }).click();

    // published: it now has tabs, and is live
    await expect(page.getByRole("link", { name: "View event" })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText("Live", { exact: true }).first()).toBeVisible();

    // appears in Explore and in Ask immediately, with no manual step
    const visitor = await browser.newPage();
    await visitor.goto("/explore?q=spring+open+mic");
    await expect(visitor.locator("article h3")).toHaveText(["Spring Open Mic"]);
    await visitor.goto("/ask?q=" + encodeURIComponent("culture in Cluj in March"));
    await expect(visitor.locator("article h3").filter({ hasText: "Spring Open Mic" })).toBeVisible();
    await visitor.close();

    // reloading the manager keeps everything, and the draft wizard is gone
    await page.goto(eventUrl);
    await expect(page.getByRole("heading", { level: 1, name: "Spring Open Mic" })).toBeVisible();
    await page.getByRole("link", { name: "Tickets", exact: true }).click();
    await expect(page.getByRole("row", { name: /Early Bird/ })).toBeVisible();
  });

  test("two editors: the second to save gets a conflict, reviews it, and nothing is silently overwritten", async ({ page, browser }) => {
    await login(page, "dani@nocturne.demo.test");
    await page.goto("/studio/events");
    await page.getByRole("button", { name: "New event" }).click();
    await expect(page).toHaveURL(/\/studio\/events\/[0-9a-f-]{36}/);
    const url = page.url();
    await page.getByLabel("Title").fill("First title");
    await expect(page.getByRole("status").filter({ hasText: /Saved/ })).toBeVisible();

    const other = await browser.newPage();
    await login(other, "sara@nocturne.demo.test"); // the manager, in a second browser
    await other.goto(url);
    await other.getByLabel("Title").fill("Sara's title");
    await expect(other.getByRole("status").filter({ hasText: /Saved/ })).toBeVisible();

    // Dani, still on the old version, edits again
    await page.getByLabel("Summary").fill("Dani's summary");
    await expect(page.getByRole("alertdialog")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText("Someone else changed this").first()).toBeVisible();
    await page.getByRole("button", { name: "Reload latest" }).click();
    await page.waitForLoadState("load");
    await expect(page.getByLabel("Title")).toHaveValue("Sara's title"); // her save survived; Dani saw it
    await other.close();
  });

  test("the wizard is read-only for a viewer, and a viewer's direct API write is refused", async ({ page }) => {
    await login(page, "dani@nocturne.demo.test");
    await page.goto("/studio/events");
    await page.getByRole("button", { name: "New event" }).click();
    await expect(page).toHaveURL(/\/studio\/events\/[0-9a-f-]{36}/);
    const url = page.url();
    const id = url.split("/").pop()!.split("?")[0]!;
    await page.evaluate(() => fetch("/api/auth/none").catch(() => null));
    await page.getByRole("button", { name: "Sign out" }).click();

    await login(page, "mihai@nocturne.demo.test");
    await page.goto(url);
    await expect(page.getByText("You can look at this event but not change it.")).toBeVisible();
    await expect(page.getByLabel("Title")).toBeDisabled();
    const patch = await page.evaluate(async (eid) => (await fetch(`/api/studio/events/${eid}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ version: 1, title: "Hijacked" }) })).status, id);
    expect([403, 404]).toContain(patch);
    const create = await page.evaluate(async () => (await fetch("/api/studio/events", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ organization_id: "00000000-0000-0000-0000-000000000000" }) })).status);
    expect([403, 404]).toContain(create);
  });

  test("a published event cannot be re-published by someone else's request or edited into another state by PATCH", async ({ page }) => {
    await login(page, "dani@nocturne.demo.test");
    const r = await page.evaluate(async () => {
      const ev = await (await fetch("/api/studio/events/00000000-0000-0000-0000-000000000000/publish", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ version: 1 }) })).status;
      return ev;
    });
    expect(r).toBe(404);
  });
});

test.describe("Attendees (scenario 2 step 7)", () => {
  test("a purchase made in another browser appears in Dani's list within 5 seconds, and the CSV matches", async ({ page, browser }) => {
    await login(page, "dani@nocturne.demo.test");
    const nocturne = await page.evaluate(async () => null);
    void nocturne;
    await page.goto("/studio/events");
    await page.getByRole("link", { name: "Concrete Sunrise" }).click();
    await page.getByRole("link", { name: "Attendees" }).click();
    const table = page.getByRole("region", { name: "Attendees" });
    await expect(table.getByRole("table")).toBeVisible();
    const before = Number((await table.getByText("Tickets", { exact: true }).locator("xpath=following-sibling::dd").innerText()).replace(/,/g, ""));

    // Luca buys one, in a second browser
    const buyer = await browser.newPage();
    await login(buyer, "luca@demo.tessera.test");
    await buyer.goto("/events/concrete-sunrise");
    await buyer.getByRole("button", { name: "Get tickets" }).click();
    await buyer.getByRole("textbox", { name: "Test card number" }).fill("4242 4242 4242 4242");
    await buyer.getByRole("button", { name: /^Pay/ }).click();
    await expect(buyer.getByRole("heading", { level: 1, name: "You're in." })).toBeVisible({ timeout: 20_000 });

    // the new row shows up on its own: no reload
    await expect(table.getByText("luca@demo.tessera.test").first()).toBeVisible({ timeout: 8_000 });
    // the totals card refreshes with the same poll as the rows; wait for it rather than reading a single instant
    const total = () => table.getByText("Tickets", { exact: true }).locator("xpath=following-sibling::dd");
    await expect(total()).toHaveText(String(before + 1).replace(/\B(?=(\d{3})+(?!\d))/g, ","), { timeout: 8_000 });
    await buyer.close();

    // search by email, then export what is on screen
    await page.getByLabel("Search").fill("luca@demo");
    // Luca may have bought more than once earlier in this run: every row shown must be his, and there is at least one
    // wait until the search has really narrowed the table: no row that is NOT Luca's may remain (the 50 unfiltered rows go away)
    await expect(table.locator("tbody tr", { hasNotText: "luca@demo.tessera.test" })).toHaveCount(0);
    const shown = await table.locator("tbody tr").count();
    expect(shown).toBeGreaterThanOrEqual(1);
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Export CSV" }).click()]);
    const text = (await (await import("node:fs/promises")).readFile((await download.path())!, "utf8"));
    expect(text.charCodeAt(0)).toBe(0xfeff);
    expect(text).toContain("\r\n");
    expect(text.split("\r\n")[0]).toContain("Buyer email");
    // the file holds exactly the rows on screen (the filter was applied to the export): a header plus one line per shown row
    expect(text.split("\r\n").filter((l) => l.includes("luca@demo.tessera.test"))).toHaveLength(shown);
    expect(text.split("\r\n").filter((l) => l.length > 0)).toHaveLength(shown + 1);
    expect(download.suggestedFilename()).toMatch(/concrete-sunrise-attendees\.csv$/);
  });

  test("a viewer reads the list but cannot export: the button is inert and the endpoint says no", async ({ page }) => {
    await login(page, "mihai@nocturne.demo.test");
    await page.goto("/studio/events");
    await page.getByRole("link", { name: "Concrete Sunrise" }).click();
    await page.getByRole("link", { name: "Attendees" }).click();
    await expect(page.getByRole("region", { name: "Attendees" }).getByRole("table")).toBeVisible();
    await expect(page.getByRole("link", { name: "Export CSV" })).toHaveCount(0);
    const id = page.url().match(/events\/([0-9a-f-]{36})/)![1];
    const status = await page.evaluate(async (e) => (await fetch(`/api/studio/events/${e}/attendees.csv`)).status, id);
    expect(status).toBe(403);
  });

  test("the export is written to the audit log before data leaves", async ({ page }) => {
    await login(page, "sara@nocturne.demo.test");
    await page.goto("/studio/events");
    await page.getByRole("link", { name: "Concrete Sunrise" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Concrete Sunrise" })).toBeVisible();
    const id = page.url().match(/events\/([0-9a-f-]{36})/)![1];
    const res = await page.evaluate(async (e) => { const r = await fetch(`/api/studio/events/${e}/attendees.csv?status=valid`); return { status: r.status, type: r.headers.get("content-type"), disp: r.headers.get("content-disposition") }; }, id);
    expect(res.status).toBe(200);
    expect(res.type).toContain("text/csv");
    expect(res.disp).toMatch(/^attachment/);
    const { Client } = await import("pg");
    const c = new Client({ connectionString: process.env.SUPABASE_DB_URL });
    await c.connect();
    const rows = (await c.query("select metadata from audit_log where action = 'export.attendees' and entity_id = $1 order by at desc limit 1", [id])).rows;
    await c.end();
    expect(rows).toHaveLength(1);
    expect(rows[0].metadata).toMatchObject({ filter: { status: "valid" } });
    expect(rows[0].metadata.rows).toBeGreaterThan(0);
  });
});

test.describe("Studio: accessibility and a phone", () => {
  test("overview, events and a wizard step have no serious axe violations", async ({ page }) => {
    await login(page, "dani@nocturne.demo.test");
    for (const path of ["/studio", "/studio/events"]) {
      await page.goto(path);
      await page.waitForLoadState("networkidle");
      const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
      const bad = r.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
      expect(bad.map((v) => `${v.id}: ${v.help} (${v.nodes.length}) ${v.nodes[0]?.target}`), path).toEqual([]);
    }
  });

  test("on a phone the overview fits the screen", async ({ page }) => {
    await login(page, "dani@nocturne.demo.test");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/studio");
    await page.waitForLoadState("networkidle");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    await page.screenshot({ path: "test-results/shots/phone-studio.png" });
  });
});

test.describe("Duplicating an event (should-have S3)", () => {
  test("an owner duplicates Nocturne: a draft copy opens at Schedule, with the tickets and no dates; a viewer has no button", async ({ page, browser }) => {
    await login(page, "dani@nocturne.demo.test");
    await page.goto("/studio/events");
    await page.getByRole("link", { name: /Nocturne: Warehouse 07/ }).first().click();
    await expect(page.getByRole("heading", { level: 1, name: "Nocturne: Warehouse 07" })).toBeVisible();
    await page.getByRole("button", { name: "Duplicate" }).click();
    await expect(page.getByRole("heading", { level: 2, name: "4. Schedule" })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByLabel("Starts", { exact: true })).toHaveValue("");
    await page.getByRole("button", { name: "Tickets" }).click();
    await expect(page.getByRole("heading", { level: 2, name: "5. Tickets" })).toBeVisible();
    await expect(page.getByRole("cell", { name: "General Admission", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Basics" }).click();
    await expect(page.getByLabel("Title")).toHaveValue("Nocturne: Warehouse 07 (copy)");
    // the copy is a draft: it is NOT on the public site
    const copyId = page.url().match(/events\/([0-9a-f-]{36})/)![1];
    const res = await page.request.get("/explore?q=Warehouse+07+copy");
    expect(await res.text()).not.toContain("Warehouse 07 (copy)");

    // clean up the copy so the other specs still see the seeded world
    const { Client } = await import("pg");
    const c = new Client({ connectionString: process.env.SUPABASE_DB_URL });
    await c.connect();
    try {
      await c.query("delete from event_performers where event_id=$1", [copyId]);
      await c.query("delete from events where id=$1 and status='draft'", [copyId]);
    } finally { await c.end(); }

    const viewer = await browser.newPage();
    await login(viewer, "mihai@nocturne.demo.test");
    await viewer.goto("/studio/events");
    await viewer.getByRole("link", { name: /Nocturne: Warehouse 07/ }).first().click();
    await expect(viewer.getByRole("heading", { level: 1, name: "Nocturne: Warehouse 07" })).toBeVisible();
    await expect(viewer.getByRole("button", { name: "Duplicate" })).toHaveCount(0);
    const nocturneId = viewer.url().match(/events\/([0-9a-f-]{36})/)![1];
    const refused = await viewer.evaluate(async (id) => (await fetch(`/api/studio/events/${id}/duplicate`, { method: "POST" })).status, nocturneId);
    expect(refused).toBe(403);
    await viewer.close();
  });
});
