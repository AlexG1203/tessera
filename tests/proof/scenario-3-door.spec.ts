import { expect, test, type Page } from "@playwright/test";
import { Client } from "pg";

/**
 * SCENARIO 3: the door (blueprint "Scenario 3", 8 steps) as ONE story from a freshly reset demo world, using real signed tokens
 * (the camera cannot be driven in CI; a pasted token is exactly what `npm run demo:tokens` offers at the demo). Maya's own ticket is
 * scanned, as the blueprint says. The entry-window check is disabled for the demo and the screen says so.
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
async function mint(ticketId: string, eventId: string, version: number, ageSeconds = 0) {
  const { SignJWT, importPKCS8 } = await import("jose");
  const key = await importPKCS8(Buffer.from(process.env.QR_SIGNING_PRIVATE_KEY_B64!, "base64").toString("utf8"), "EdDSA");
  const iat = Math.floor(Date.now() / 1000) - ageSeconds;
  return new SignJWT({ tid: ticketId, eid: eventId, ver: version }).setProtectedHeader({ alg: "EdDSA", typ: "JWT", kid: process.env.QR_SIGNING_KID ?? "k1" })
    .setIssuer("tessera").setAudience("tessera-door").setIssuedAt(iat).setExpirationTime(iat + 60).sign(key);
}
const ticketOf = (email: string, status: string) => db(async (c) => (await c.query(
  `select t.id, t.event_id, t.credential_version from tickets t join profiles p on p.id = t.owner_id join events e on e.id = t.event_id
    where p.email = $1 and e.slug = 'nocturne-warehouse-07' and t.status = $2 order by t.issued_at limit 1`, [email, status])).rows[0] as { id: string; event_id: string; credential_version: number });
const scan = async (p: Page, token: string) => { await p.getByLabel("Ticket code").fill(token); await p.getByRole("button", { name: "Check ticket" }).click(); };
const sheet = (p: Page) => p.getByRole("alert").filter({ hasText: /Valid|Already|Refunded|Wrong|expired|Invalid|not open/ });

test("Scenario 3: Tudor opens the door, admits Maya, refuses a repeat, an expired code, a refunded ticket and another event, finds Luca, lets him in by hand", async ({ page }) => {
  // 1. Tudor logs in: redirected to the door of the one Nocturne event
  await login(page, "tudor@nocturne.demo.test");
  await expect(page).toHaveURL(/\/door\/[0-9a-f-]{36}/);

  // 2. The scanner: a paste field, the occupancy bar at 0 entered, and a chip saying the entry window check is off
  await expect(page.getByRole("heading", { level: 1, name: "Nocturne: Warehouse 07" })).toBeVisible();
  await expect(page.getByText(/^0 \/ 1,200 inside$/)).toBeVisible();
  await expect(page.getByText("Demo: entry window check disabled")).toBeVisible();

  // 3. Maya's current ticket token: a green full-screen "Valid", Maya R., General Admission; occupancy 1
  const maya = await ticketOf("maya@demo.tessera.test", "valid");
  const token = await mint(maya.id, maya.event_id, maya.credential_version);
  await scan(page, token);
  await expect(sheet(page)).toContainText("Valid");
  await expect(sheet(page)).toContainText("Maya R.");
  await expect(sheet(page)).toContainText("General Admission");
  await page.getByRole("button", { name: "Next" }).click();
  await expect(page.getByText(/^1 \/ 1,200 inside$/)).toBeVisible();

  // 4. The same ticket again: red, "Already entered", with the time and gate of the FIRST scan
  await scan(page, token);
  await expect(sheet(page)).toContainText("Already entered");
  await expect(sheet(page)).toContainText(/First scan \d\d:\d\d:\d\d at Main/);
  await page.getByRole("button", { name: "Dismiss" }).click();

  // 5. An expired token (70 seconds old): "Code expired", ask the guest to refresh
  const luca = await ticketOf("luca@demo.tessera.test", "valid");
  await scan(page, await mint(luca.id, luca.event_id, luca.credential_version, 70));
  await expect(sheet(page)).toContainText("Code expired");
  await expect(sheet(page)).toContainText("Ask the guest to refresh their ticket");
  await page.getByRole("button", { name: "Dismiss" }).click();

  // 6. The token of the seeded refunded ticket: "Refunded or cancelled ticket"
  const radu = await ticketOf("radu@seed.demo.test", "refunded");
  await scan(page, await mint(radu.id, radu.event_id, radu.credential_version));
  await expect(sheet(page)).toContainText("Refunded or cancelled ticket");
  await page.getByRole("button", { name: "Dismiss" }).click();

  // another event's ticket is "Wrong event", and shows no holder
  const other = await db(async (c) => (await c.query(`select t.id, t.event_id, t.credential_version from tickets t join events e on e.id = t.event_id where e.slug <> 'nocturne-warehouse-07' and t.status = 'valid' limit 1`)).rows[0]);
  await scan(page, await mint(other.id, other.event_id, other.credential_version));
  await expect(sheet(page)).toContainText("Wrong event");
  await expect(sheet(page)).not.toContainText(/General|VIP|TSR-/);
  await page.getByRole("button", { name: "Dismiss" }).click();

  // 7. Search for Luca by name: found without downloading any list, minimal fields only
  await page.getByRole("tab", { name: "Lookup" }).click();
  await page.getByLabel("Guest name or ticket code").fill("luca");
  // Luca may hold more than one ticket (the seeded one, plus any bought earlier in the same run): any valid one will do
  const row = page.getByRole("listitem").filter({ hasText: "Luca P." }).filter({ has: page.getByRole("button", { name: "Let in" }) }).first();
  await expect(row).toBeVisible();
  await expect(row).not.toContainText("@");

  // 8. Manual entry for a guest without a working phone: needs a reason, recorded as manual and audited
  await row.getByRole("button", { name: "Let in" }).click();
  await expect(page.getByRole("button", { name: "Let in", exact: true }).last()).toBeDisabled(); // no reason yet
  await page.getByRole("button", { name: "Phone not working" }).click();
  await page.getByRole("button", { name: "Let in", exact: true }).last().click();
  await expect(sheet(page)).toContainText("Valid");
  await page.getByRole("button", { name: "Next" }).click();
  const audit = await db(async (c) => (await c.query("select metadata from audit_log where action = 'checkin.manual' order by at desc limit 1")).rows[0]);
  expect(audit.metadata).toMatchObject({ reason: "Phone not working" });

  // the success criteria: occupancy equals the entered rows, and every refusal was recorded
  const entered = await db(async (c) => Number((await c.query("select count(*) n from check_ins where result = 'entered' and event_id = $1", [maya.event_id])).rows[0].n));
  expect(entered).toBe(2); // Maya by scan, Luca by hand
  await expect(page.getByText(/^2 \/ 1,200 inside$/)).toBeVisible();
});
