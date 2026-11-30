import { expect, test, type Page } from "@playwright/test";
import { Client } from "pg";

/**
 * SCENARIO 2: the organizer (blueprint "Scenario 2", 8 steps) as ONE story from a freshly reset demo world. Dani builds Spring Open
 * Mic, Maya buys it in a second browser with no manual database step, Dani sees her order, Mihai (viewer) cannot write.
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
const next = (p: Page) => p.getByRole("button", { name: "Continue" }).click();
const onStep = (p: Page, n: number, name: string) => expect(p.getByRole("heading", { level: 2, name: `${n}. ${name}` })).toBeVisible();

test("Scenario 2: log in, read the overview, create and publish Spring Open Mic, sell a ticket, see the attendee, check permissions", async ({ page, browser }) => {
  // 1. Log in as Dani: redirected to /studio because of the Nocturne Collective membership
  await login(page, "dani@nocturne.demo.test");
  await expect(page).toHaveURL(/\/studio/);

  // 2. The overview: organization KPIs, the 8 week chart, and the pace on Nocturne (1,090 of 1,200)
  await expect(page.getByRole("region", { name: "Key numbers" })).toContainText("Revenue");
  await expect(page.getByRole("region", { name: "Key numbers" })).toContainText("Tickets sold");
  await expect(page.getByRole("heading", { name: "Sales, last 8 weeks" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Sales pace" }).getByText(/^1,\d{3} of 1,200 sold$/)).toBeVisible(); // 1,090 in a fresh world; a few more once scenario 1 has bought tickets
  await expect(page.getByText("Halcyon Arena Night")).toHaveCount(0); // no other organization's data

  // 3. Create an event: the 7-step wizard, autosave after each step
  await page.getByRole("navigation", { name: "Studio" }).getByRole("link", { name: "Events" }).click();
  await page.getByRole("button", { name: "New event" }).click();
  await expect(page).toHaveURL(/\/studio\/events\/[0-9a-f-]{36}/);
  const eventUrl = page.url();
  const saved = () => expect(page.getByRole("status").filter({ hasText: /Saved/ })).toBeVisible();
  await onStep(page, 1, "Basics");
  await page.getByLabel("Title").fill("Spring Open Mic");
  await page.getByLabel("Summary").fill("An open stage night for new voices.");
  await page.getByLabel("Category").selectOption("culture");
  await page.getByLabel("Tags").fill("open-mic, comedy");
  await saved(); await next(page);
  await onStep(page, 2, "Story");
  await page.getByLabel("Description").fill("Sign up on the night and play five minutes.\n\nAll voices welcome.");
  await saved(); await next(page);
  await onStep(page, 3, "Venue");
  await page.getByRole("combobox", { name: "Venue" }).selectOption({ label: "Cluj Cultural Hall, Cluj-Napoca (300 seats)" });
  await saved(); await next(page);
  await onStep(page, 4, "Schedule");
  await page.getByLabel("Starts", { exact: true }).fill("2027-03-13T19:00");
  await page.getByLabel("Ends", { exact: true }).fill("2027-03-13T22:00");
  await page.getByRole("button", { name: /Open sales now/ }).click();
  await saved(); await next(page);

  // 4. Tiers: 350 against a venue of 300 is blocked with a clear message; correcting to 300 passes
  await onStep(page, 5, "Tickets");
  const addTier = async (name: string, price: string, qty: string) => {
    await page.getByLabel("New ticket type").fill(name);
    await page.getByLabel("Price (EUR)").fill(price);
    await page.getByLabel("Quantity", { exact: true }).fill(qty);
    await page.getByRole("button", { name: "Add", exact: true }).click();
  };
  await addTier("Early Bird", "15", "200");
  await expect(page.getByRole("cell", { name: "Early Bird", exact: true })).toBeVisible();
  await addTier("General", "20", "150"); // 350 in total
  await expect(page.getByText("Tiers total 350; capacity is 300.")).toBeVisible();
  await expect(page.getByRole("cell", { name: "General", exact: true })).toHaveCount(0); // refused, not stored
  await addTier("General", "20", "100"); // 300 exactly
  await expect(page.getByRole("cell", { name: "General", exact: true })).toBeVisible();
  await expect(page.getByText("300 of 300 seats assigned to ticket types")).toBeVisible();
  await next(page);
  await onStep(page, 6, "Lineup");
  await page.getByLabel("Add a performer").fill("Open Mic Collective");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByRole("listitem").filter({ hasText: "Open Mic Collective" })).toBeVisible();

  // 5. Publish: the checklist lists blockers until fixed. Remove the summary to show one, then fix it.
  await page.getByRole("button", { name: "Basics" }).click();
  await page.getByLabel("Summary").fill("");
  await saved();
  await page.getByRole("button", { name: "Review and publish" }).click();
  await expect(page.getByText("Add a one-line summary.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Publish event" })).toBeDisabled();
  await page.getByRole("button", { name: "Fix in step 1" }).click();
  await page.getByLabel("Summary").fill("An open stage night for new voices.");
  await saved();
  await page.getByRole("button", { name: "Review and publish" }).click();
  await expect(page.getByText("Ready to publish")).toBeVisible();
  await page.getByRole("button", { name: "Publish event" }).click();
  await expect(page.getByRole("link", { name: "View event" })).toBeVisible({ timeout: 15_000 });

  // the event is live in Explore and in Ask, with no manual step
  const maya = await browser.newPage();
  await maya.goto("/explore?q=spring+open+mic");
  await expect(maya.locator("article h3")).toHaveText(["Spring Open Mic"]);
  await maya.goto("/ask?q=" + encodeURIComponent("culture in Cluj in March"));
  await expect(maya.locator("article h3").filter({ hasText: "Spring Open Mic" })).toBeVisible();

  // 6. Maya buys a ticket in another browser: it completes with no manual database step
  await login(maya, "maya@demo.tessera.test");
  await maya.goto("/events/" + (await db(async (c) => (await c.query("select slug from events where title = 'Spring Open Mic'")).rows[0].slug)));
  await maya.getByRole("button", { name: "Get tickets" }).click();
  await maya.getByRole("textbox", { name: "Test card number" }).fill("4242 4242 4242 4242");
  await maya.getByRole("button", { name: /^Pay/ }).click();
  await expect(maya.getByRole("heading", { level: 1, name: "You're in." })).toBeVisible({ timeout: 20_000 });

  // 7. The Attendees tab: Maya's order appears within 5 seconds, and the CSV downloads
  await page.goto(`${eventUrl.split("?")[0]}?tab=attendees`);
  const table = page.getByRole("region", { name: "Attendees" });
  await expect(table.getByText("maya@demo.tessera.test").first()).toBeVisible({ timeout: 8_000 });
  await expect(table.locator("tbody tr").first()).toContainText("Valid");
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Export CSV" }).click()]);
  const csv = await (await import("node:fs/promises")).readFile((await download.path())!, "utf8");
  expect(csv).toContain("maya@demo.tessera.test");
  expect(csv.split("\r\n")[0]).toContain("Ticket code");
  await maya.close();

  // 8. Permissions: Mihai (viewer) sees Studio read-only; edits and publish are refused
  const mihai = await browser.newPage();
  await login(mihai, "mihai@nocturne.demo.test");
  await expect(mihai).toHaveURL(/\/studio/);
  await expect(mihai.getByText(/View only/).first()).toBeVisible();
  await mihai.getByRole("navigation", { name: "Studio" }).getByRole("link", { name: "Events" }).click();
  await expect(mihai.getByRole("button", { name: "New event" })).toHaveCount(0);
  const id = eventUrl.match(/events\/([0-9a-f-]{36})/)![1];
  const refused = await mihai.evaluate(async (e) => {
    const patch = await fetch(`/api/studio/events/${e}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ version: 1, title: "Hijacked" }) });
    const publish = await fetch(`/api/studio/events/${e}/publish`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ version: 1 }) });
    const csvRes = await fetch(`/api/studio/events/${e}/attendees.csv`);
    return [patch.status, publish.status, csvRes.status];
  }, id);
  for (const s of refused) expect([403, 404]).toContain(s);
  await mihai.close();
});
