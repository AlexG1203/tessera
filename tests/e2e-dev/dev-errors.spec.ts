import { expect, test, type ConsoleMessage, type Page } from "@playwright/test";

/**
 * DEV-MODE error hunt (npm run test:dev-errors). The normal browser suite runs against a production build, where React's development warnings do
 * not exist, so it cannot see what Next's dev indicator (the circle in the corner) reports. This walks the real actions in a DEV server and fails on
 * anything the browser console or the page reports as an error or a warning. Known harmless noise is listed in IGNORE with the reason.
 */
const PASSWORD = "Demo!2026";
const IGNORE: Array<[RegExp, string]> = [
  [/Download the React DevTools/i, "React's own hint"],
  [/\[HMR\]|Fast Refresh/i, "dev reload chatter"],
  [/favicon/i, "no favicon request is a browser matter"],
  [/Failed to load resource.*(tile\.openstreetmap\.org|ERR_(INTERNET_DISCONNECTED|NAME_NOT_RESOLVED))/i, "map tiles need the internet"],
];
// what the ignore list swallowed is counted and printed, so a too-broad entry can never hide a real problem unnoticed
const swallowed = new Map<string, number>();
const ignored = (text: string) => {
  const hit = IGNORE.find(([re]) => re.test(text));
  if (hit) swallowed.set(hit[1], (swallowed.get(hit[1]) ?? 0) + 1);
  return Boolean(hit);
};

interface Found { where: string; kind: string; text: string }
function watch(page: Page, where: () => string, into: Found[]) {
  page.on("console", (m: ConsoleMessage) => {
    if (m.type() !== "error" && m.type() !== "warning") return;
    if (ignored(m.text())) return;
    into.push({ where: where(), kind: `console.${m.type()}`, text: m.text().slice(0, 600) });
  });
  page.on("pageerror", (e) => { if (!ignored(e.message)) into.push({ where: where(), kind: "pageerror", text: e.message.slice(0, 600) }); });
  page.on("requestfailed", (r) => { const u = r.url(); if (!ignored(u) && !/_next\/static|hot-update|__nextjs/.test(u) && r.failure()?.errorText !== "net::ERR_ABORTED") into.push({ where: where(), kind: "requestfailed", text: `${r.method()} ${u} ${r.failure()?.errorText}` }); });
  page.on("response", (r) => { if (r.status() >= 500) into.push({ where: where(), kind: `http ${r.status()}`, text: `${r.request().method()} ${r.url()}` }); });
}

async function login(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await Promise.all([
    page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.startsWith("/login")),
    page.getByRole("button", { name: "Sign in" }).click(),
  ]);
}

test.describe("dev-mode errors", () => {
  test("walk the real actions and report everything the browser complains about", async ({ page, browser }) => {
    test.setTimeout(480_000);
    const found: Found[] = [];
    let step = "start";
    watch(page, () => step, found);
    const at = async (name: string, fn: () => Promise<unknown>) => { step = name; try { await fn(); } catch (e) { found.push({ where: name, kind: "STEP FAILED", text: String(e).slice(0, 400) }); } };

    // public pages
    for (const p of ["/", "/explore", "/explore?category=conference", "/ask", "/ask?q=jazz+in+Constanta", "/register", "/login", "/events/nocturne-warehouse-07", "/events/lowlight", "/events/does-not-exist"]) {
      await at(`visit ${p}`, async () => { await page.goto(p); await page.waitForLoadState("networkidle"); });
    }
    await at("explore filters", async () => {
      await page.goto("/explore");
      await page.getByRole("button", { name: "This weekend" }).click();
      await page.getByRole("button", { name: "Concert" }).click();
      await page.waitForLoadState("networkidle");
    });
    await at("ask from the home page", async () => {
      await page.goto("/");
      await page.getByRole("search", { name: "Ask Tessera" }).getByRole("searchbox").fill("electronic in Bucharest this weekend under 40 euros");
      await page.getByRole("button", { name: "Ask", exact: true }).click();
      await page.waitForLoadState("networkidle");
    });

    // an attendee: quantity, hold, checkout, pay, wallet
    await at("sign in as Maya", () => login(page, "maya@demo.tessera.test"));
    await at("event page quantity and tier", async () => {
      await page.goto("/events/nocturne-warehouse-07");
      await page.getByRole("button", { name: "One more ticket" }).click();
      await page.getByRole("button", { name: "One fewer ticket" }).click();
      await page.waitForLoadState("networkidle");
    });
    await at("hold and release", async () => {
      await page.getByRole("button", { name: "Get tickets" }).click();
      await expect(page).toHaveURL(/checkout\?hold=/);
      await page.waitForLoadState("networkidle");
      await page.getByRole("button", { name: "Change selection" }).click();
      await expect(page).toHaveURL(/\/events\/nocturne-warehouse-07/);
    });
    await at("pay with the test card", async () => {
      await page.goto("/events/concrete-sunrise");
      await page.getByRole("button", { name: "Get tickets" }).click();
      await expect(page).toHaveURL(/checkout\?hold=/);
      await page.getByRole("textbox", { name: "Test card number" }).fill("4242 4242 4242 4242");
      await page.getByRole("button", { name: /^Pay/ }).click();
      await expect(page.getByRole("heading", { level: 1, name: "You're in." })).toBeVisible({ timeout: 30_000 });
      await page.waitForLoadState("networkidle");
    });
    await at("declined card, then retry", async () => {
      await page.goto("/events/stage-left-comedy-night");
      await page.getByRole("button", { name: "Get tickets" }).click();
      await expect(page).toHaveURL(/checkout\?hold=/);
      await page.getByRole("textbox", { name: "Test card number" }).fill("4000 0000 0000 0002");
      await page.getByRole("button", { name: /^Pay/ }).click();
      await page.waitForTimeout(4_000);
      await page.waitForLoadState("networkidle");
    });
    await at("wallet and a living ticket", async () => {
      await page.goto("/account/tickets");
      await page.waitForLoadState("networkidle");
      await page.locator("a", { hasText: "Nocturne: Warehouse 07" }).first().click();
      await expect(page.getByRole("img", { name: /Entry QR code/ })).toBeVisible({ timeout: 20_000 });
      await page.waitForTimeout(3_000);
    });

    // a Crew Plan, host and guest
    await at("crew plan: create", async () => {
      await page.goto("/events/nocturne-warehouse-07");
      await page.getByRole("radio", { name: /General Admission/ }).check();
      await page.getByRole("button", { name: "Buy with friends" }).click();
      await page.getByRole("button", { name: "Create plan" }).click();
      await expect(page).toHaveURL(/\/plans\/[0-9a-f-]{36}/);
      await page.waitForTimeout(7_000);          // the plan page polls: let a few polls happen
    });
    const planUrl = page.url();
    await at("crew plan: a guest joins", async () => {
      const luca = await browser.newPage();
      watch(luca, () => `luca: ${step}`, found);
      await login(luca, "luca@demo.tessera.test");
      await luca.goto(planUrl);
      await luca.getByRole("button", { name: "Join this plan" }).click();
      await luca.waitForTimeout(4_000);
      await luca.close();
    });
    await at("crew plan: cancel", async () => {
      await page.goto(planUrl);
      const cancel = page.getByRole("button", { name: /Cancel (the )?plan/i });
      if (await cancel.count()) { await cancel.first().click(); await page.waitForTimeout(2_000); }
    });

    // an organizer: overview, wizard, publish, attendees
    const dani = await browser.newPage();
    watch(dani, () => `dani: ${step}`, found);
    await at("sign in as Dani", () => login(dani, "dani@nocturne.demo.test"));
    await at("studio overview and events", async () => {
      await dani.goto("/studio"); await dani.waitForLoadState("networkidle");
      await dani.goto("/studio/events"); await dani.waitForLoadState("networkidle");
    });
    await at("studio: new event wizard, every step", async () => {
      await dani.getByRole("button", { name: "New event" }).click();
      await expect(dani).toHaveURL(/\/studio\/events\/[0-9a-f-]{36}/);
      await dani.getByLabel("Title").fill("Dev Probe Night");
      await dani.getByLabel("Summary").fill("A probe of the wizard.");
      await dani.getByLabel("Category").selectOption("culture");
      for (let i = 0; i < 5; i++) { await dani.waitForTimeout(1_200); await dani.getByRole("button", { name: "Continue" }).click().catch(() => undefined); }
      await dani.waitForLoadState("networkidle");
    });
    await at("studio: a live event, every tab", async () => {
      await dani.goto("/studio/events");
      await dani.getByRole("link", { name: /Nocturne: Warehouse 07/ }).first().click();
      const base = dani.url().split("?")[0]!;
      for (const tab of ["overview", "tickets", "attendees", "promo", "settings"]) { await dani.goto(`${base}?tab=${tab}`); await dani.waitForLoadState("networkidle"); }
      await dani.goto("/studio/analytics"); await dani.waitForLoadState("networkidle");
    });
    await dani.close();

    // the door
    const tudor = await browser.newPage();
    watch(tudor, () => `tudor: ${step}`, found);
    await at("door: sign in, tabs, lookup", async () => {
      await login(tudor, "tudor@nocturne.demo.test");
      await expect(tudor).toHaveURL(/\/door\//);
      await tudor.getByRole("tab", { name: "Lookup" }).click();
      await tudor.getByLabel("Guest name or ticket code").fill("luca");
      await tudor.waitForTimeout(1_500);
      await tudor.getByRole("tab", { name: "Scan" }).click();
      await tudor.getByLabel("Ticket code").fill("not-a-real-code");
      await tudor.getByRole("button", { name: "Check ticket" }).click();
      await tudor.waitForTimeout(1_500);
    });
    await tudor.close();

    // sign out and a protected page
    await at("sign out and a protected page", async () => { await page.goto("/account/tickets"); await page.getByRole("button", { name: "Sign out" }).click().catch(() => undefined); await page.goto("/account/tickets"); await page.waitForLoadState("networkidle"); });

    // report: every distinct problem once, with where it happened
    const seen = new Map<string, Found & { n: number }>();
    for (const f of found) { const k = `${f.kind}|${f.text.slice(0, 160)}`; const prev = seen.get(k); if (prev) prev.n++; else seen.set(k, { ...f, n: 1 }); }
    const report = [...seen.values()].map((f) => `[${f.kind}] x${f.n} during "${f.where}"\n    ${f.text.replace(/\n/g, "\n    ")}`).join("\n\n");
    console.log(`\n(ignored on purpose: ${[...swallowed].map(([why, n]) => `${n} x ${why}`).join("; ") || "nothing"})`);
    console.log(`\n===== DEV-MODE REPORT: ${seen.size} distinct problem(s) =====\n${report || "none"}\n===== END =====`);
    expect(seen.size, report).toBe(0);
  });
});
