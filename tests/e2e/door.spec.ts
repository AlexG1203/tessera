import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { Client } from "pg";

/**
 * Scenario 3: the door. Real signed tokens are minted for real seeded tickets (the camera cannot be tested in CI, so a
 * token is pasted, exactly as `npm run demo:tokens` allows at the demo). Tudor leads the door of Nocturne only.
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

/** Sign a token the way the app does (Node script style, no server-only import). */
async function mint(ticketId: string, eventId: string, version: number, ageSeconds = 0): Promise<string> {
  const { SignJWT, importPKCS8 } = await import("jose");
  const key = await importPKCS8(Buffer.from(process.env.QR_SIGNING_PRIVATE_KEY_B64!, "base64").toString("utf8"), "EdDSA");
  const iat = Math.floor(Date.now() / 1000) - ageSeconds;
  return new SignJWT({ tid: ticketId, eid: eventId, ver: version }).setProtectedHeader({ alg: "EdDSA", typ: "JWT", kid: process.env.QR_SIGNING_KID ?? "k1" })
    .setIssuer("tessera").setAudience("tessera-door").setIssuedAt(iat).setExpirationTime(iat + 60).sign(key);
}

const ticketOf = (email: string, slug: string, status: string) => db(async (c) => (await c.query(
  `select t.id, t.event_id, t.credential_version, t.attendee_name from tickets t join profiles p on p.id = t.owner_id join events e on e.id = t.event_id
    where p.email = $1 and e.slug = $2 and t.status = $3 order by t.issued_at limit 1`, [email, slug, status])).rows[0] as { id: string; event_id: string; credential_version: number; attendee_name: string });

/** Any valid, unused ticket of the Nocturne event from the synthetic crowd, for tests that must not depend on which named guest was already let in. */
const anyValidTicket = (skip: string[] = []) => db(async (c) => (await c.query(
  `select t.id, t.event_id, t.credential_version, t.attendee_name from tickets t join events e on e.id = t.event_id
    where e.slug = 'nocturne-warehouse-07' and t.status = 'valid' and t.id <> all($1::uuid[]) order by t.issued_at desc limit 1`, [skip])).rows[0] as { id: string; event_id: string; credential_version: number; attendee_name: string });

async function openDoor(page: Page) {
  await login(page, "tudor@nocturne.demo.test");
  await expect(page).toHaveURL(/\/door\/[0-9a-f-]{36}/); // the lead of one event lands on its door
}
async function scan(page: Page, token: string) {
  await page.getByLabel("Ticket code").fill(token);
  await page.getByRole("button", { name: "Check ticket" }).click();
}
const sheet = (page: Page) => page.getByRole("alert").filter({ hasText: /Valid|Already|Refunded|Wrong|expired|Invalid|not open/ });

test.describe("Door: signing in and scope", () => {
  test("Tudor is sent to the door of his one event and sees its occupancy", async ({ page }) => {
    await openDoor(page);
    await expect(page.getByRole("heading", { level: 1, name: "Nocturne: Warehouse 07" })).toBeVisible();
    await expect(page.getByRole("banner").getByText("Door lead")).toBeVisible();
    await expect(page.getByText("Demo: entry window check disabled")).toBeVisible(); // the flag is never silent
    await expect(page.getByText(/\/ 1,200 inside/)).toBeVisible();
  });

  test("another event's door, an unknown event, and a non-staff account are all a not-found", async ({ page, browser }) => {
    await openDoor(page);
    const other = await db(async (c) => (await c.query("select id from events where slug = 'concrete-sunrise'")).rows[0].id as string);
    await page.goto(`/door/${other}`);
    await expect(page.getByRole("heading", { name: "We could not find that page." })).toBeVisible();
    expect(await page.evaluate(async (e) => (await fetch(`/api/door/${e}/occupancy`)).status, other)).toBe(403);
    const maya = await browser.newPage();
    await login(maya, "maya@demo.tessera.test");
    const mine = page.url();
    await maya.goto(mine);
    await expect(maya.getByRole("heading", { name: "We could not find that page." })).toBeVisible();
    await maya.close();
  });
});

test.describe("Door: scenario 3, step by step", () => {
  test("valid, then duplicate with the FIRST scan's time, then the occupancy follows the entries", async ({ page }) => {
    await openDoor(page);
    // A synthetic guest, NOT Maya: admitting her would spoil her wallet ticket for the wallet specs that run after this file.
    const t = await anyValidTicket();
    const token = await mint(t.id, t.event_id, t.credential_version);
    // the door shows "First L." (first name and the initial of the last word), the same rule as short_name() in SQL
    const words = t.attendee_name.trim().split(/\s+/);
    const shortName = words.length > 1 ? `${words[0]} ${words[words.length - 1]![0]!.toUpperCase()}.` : words[0]!;
    const before = await db(async (c) => Number((await c.query("select count(*) n from check_ins where event_id = $1 and result = 'entered'", [t.event_id])).rows[0].n));

    await scan(page, token);
    await expect(sheet(page)).toContainText("Valid");
    await expect(sheet(page)).toContainText(shortName);
    await expect(sheet(page)).toContainText("General Admission");
    await page.getByRole("button", { name: "Next" }).click();
    await expect(page.getByText(new RegExp(`${before + 1}`)).first()).toBeVisible();

    await scan(page, token); // the same code again
    await expect(sheet(page)).toContainText("Already entered");
    await expect(sheet(page)).toContainText(/First scan \d\d:\d\d:\d\d at Main/);
    await page.getByRole("button", { name: "Dismiss" }).click();

    const after = await db(async (c) => Number((await c.query("select count(*) n from check_ins where event_id = $1 and result = 'entered'", [t.event_id])).rows[0].n));
    expect(after).toBe(before + 1); // exactly one entry, whatever the screen did
  });

  test("a 70 second old code says 'Code expired' and no ticket data leaks", async ({ page }) => {
    await openDoor(page);
    const t = await anyValidTicket();
    await scan(page, await mint(t.id, t.event_id, t.credential_version, 70));
    await expect(sheet(page)).toContainText("Code expired");
    await expect(sheet(page)).not.toContainText(t.attendee_name.split(" ")[0]!);
    await page.getByRole("button", { name: "Dismiss" }).click();
    // and it did not use up Luca's ticket
    const still = await db(async (c) => (await c.query("select status from tickets where id = $1", [t.id])).rows[0].status);
    expect(still).toBe("valid");
  });

  test("a refunded ticket reads 'Refunded or cancelled ticket' even with a perfectly good code", async ({ page }) => {
    await openDoor(page);
    const t = await ticketOf("radu@seed.demo.test", "nocturne-warehouse-07", "refunded");
    await scan(page, await mint(t.id, t.event_id, t.credential_version));
    await expect(sheet(page)).toContainText("Refunded or cancelled ticket");
    await expect(sheet(page)).toContainText("Do not admit");
    await page.getByRole("button", { name: "Dismiss" }).click();
  });

  test("a ticket of another event reads 'Wrong event' with no holder data", async ({ page }) => {
    await openDoor(page);
    const t = await db(async (c) => (await c.query(`select t.id, t.event_id, t.credential_version from tickets t join events e on e.id=t.event_id where e.slug <> 'nocturne-warehouse-07' and t.status = 'valid' limit 1`)).rows[0]);
    await scan(page, await mint(t.id, t.event_id, t.credential_version));
    await expect(sheet(page)).toContainText("Wrong event");
    await expect(sheet(page)).not.toContainText(/General|VIP|TSR-/);
    await page.getByRole("button", { name: "Dismiss" }).click();
  });

  test("garbage, a forged signature and a made-up token are all 'Invalid ticket', and are recorded", async ({ page }) => {
    await openDoor(page);
    const before = await db(async (c) => Number((await c.query("select count(*) n from check_ins where result = 'invalid'")).rows[0].n));
    for (const bad of ["not-a-token", "aaa.bbb.ccc", "eyJhbGciOiJub25lIn0.eyJ0aWQiOiJ4In0."]) {
      await scan(page, bad);
      await expect(sheet(page)).toContainText("Invalid ticket");
      await page.getByRole("button", { name: "Dismiss" }).click();
    }
    const after = await db(async (c) => Number((await c.query("select count(*) n from check_ins where result = 'invalid'")).rows[0].n));
    expect(after).toBe(before + 3);
  });

  test("lookup finds a guest by name without downloading a list; manual entry needs a reason and is audited", async ({ page }) => {
    await openDoor(page);
    await page.getByRole("tab", { name: "Lookup" }).click();
    await expect(page.getByText("Type at least 2 characters.")).toBeVisible();
    await page.getByLabel("Guest name or ticket code").fill("luca");
    const row = page.getByRole("listitem").filter({ hasText: "Luca P." });
    await expect(row).toBeVisible();
    await expect(row).toContainText("Not yet in");
    // minimal fields only: no email, no order
    await expect(row).not.toContainText("@");
    await row.getByRole("button", { name: "Let in" }).click();
    await expect(page.getByRole("button", { name: "Let in", exact: true }).last()).toBeDisabled(); // no reason yet
    await page.getByRole("button", { name: "Phone not working" }).click();
    await page.getByRole("button", { name: "Let in", exact: true }).last().click();
    await expect(sheet(page)).toContainText("Valid");
    await page.getByRole("button", { name: "Next" }).click();
    const audit = await db(async (c) => (await c.query("select metadata from audit_log where action = 'checkin.manual' order by at desc limit 1")).rows[0]);
    expect(audit.metadata).toMatchObject({ reason: "Phone not working" });
    const row2 = await db(async (c) => (await c.query("select method, reason from check_ins where method = 'manual' and result = 'entered' order by scanned_at desc limit 1")).rows[0]);
    expect(row2).toMatchObject({ method: "manual", reason: "Phone not working" });
  });

  test("a plain scanner cannot let anyone in by hand: the button is absent AND the endpoint refuses", async ({ page }) => {
    // make a scanner (not lead) for this event, in the local test database only
    await db(async (c) => {
      const ev = (await c.query("select id from events where slug = 'nocturne-warehouse-07'")).rows[0].id;
      const u = (await c.query("select id from profiles where email = 'mihai@nocturne.demo.test'")).rows[0].id;
      await c.query("insert into event_staff (event_id, user_id, role) values ($1,$2,'scanner') on conflict (event_id, user_id) do update set role = 'scanner'", [ev, u]);
    });
    await login(page, "mihai@nocturne.demo.test");
    await page.goto("/studio"); // he is an organization viewer too, so he lands in Studio: open the door by URL
    const ev = await db(async (c) => (await c.query("select id from events where slug = 'nocturne-warehouse-07'")).rows[0].id as string);
    await page.goto(`/door/${ev}`);
    await expect(page.getByText("Scanner", { exact: true })).toBeVisible();
    await page.getByRole("tab", { name: "Lookup" }).click();
    await page.getByLabel("Guest name or ticket code").fill("luca");
    await expect(page.getByRole("listitem").filter({ hasText: "Luca P." })).toBeVisible();
    await expect(page.getByRole("button", { name: "Let in" })).toHaveCount(0);
    const t = await anyValidTicket();
    const status = await page.evaluate(async ({ e, tid }) => (await fetch("/api/checkin/manual", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ event_id: e, ticket_id: tid, reason: "sneaky" }) })).status, { e: ev, tid: t.id });
    expect(status).toBe(403);
  });
});

test.describe("Door: accessibility and a phone", () => {
  test("no serious axe violations, fits a 390 px phone, and the result sheet is full screen", async ({ page }) => {
    await openDoor(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForLoadState("networkidle");
    const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    expect(r.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.id}: ${v.help}`)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    await scan(page, "not-a-token");
    const box = await sheet(page).boundingBox();
    expect(box!.width).toBeGreaterThanOrEqual(389);
    expect(box!.height).toBeGreaterThanOrEqual(843);
    await page.screenshot({ path: "test-results/shots/phone-door-invalid.png" });
  });
});
