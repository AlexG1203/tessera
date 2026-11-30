import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium, expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { Client } from "pg";
import { writeQrVideo } from "../helpers/fake-camera";

/**
 * The Door's camera, end to end: Chromium plays a video of a real signed ticket QR in place of a camera, the page reads it, and the ticket is checked
 * in ONCE. This is the same check the paste field makes, so the results (valid, duplicate, wrong event, expired) are covered by door.spec.ts; what is
 * proven here is the part only a camera can break: reading the code, not re-scanning a held phone, ignoring other QR codes, and switching off.
 */
const PASSWORD = "Demo!2026";
const DIR = join(process.cwd(), "test-results", "fake-camera");
const db = async <T,>(fn: (c: Client) => Promise<T>) => { const c = new Client({ connectionString: process.env.SUPABASE_DB_URL }); await c.connect(); try { return await fn(c); } finally { await c.end(); } };

async function mint(ticketId: string, eventId: string, version: number): Promise<string> {
  const { SignJWT, importPKCS8 } = await import("jose");
  const key = await importPKCS8(Buffer.from(process.env.QR_SIGNING_PRIVATE_KEY_B64!, "base64").toString("utf8"), "EdDSA");
  const iat = Math.floor(Date.now() / 1000);
  return new SignJWT({ tid: ticketId, eid: eventId, ver: version }).setProtectedHeader({ alg: "EdDSA", typ: "JWT", kid: process.env.QR_SIGNING_KID ?? "k1" })
    .setIssuer("tessera").setAudience("tessera-door").setIssuedAt(iat).setExpirationTime(iat + 60).sign(key);
}
const freshTicket = () => db(async (c) => (await c.query(
  `select t.id, t.event_id, t.credential_version from tickets t join events e on e.id = t.event_id
    where e.slug = 'nocturne-warehouse-07' and t.status = 'valid' and not exists (select 1 from check_ins k where k.ticket_id = t.id) order by t.issued_at desc limit 1`)).rows[0] as { id: string; event_id: string; credential_version: number });
const entries = (ticket: string) => db(async (c) => Number((await c.query("select count(*) n from check_ins where ticket_id = $1 and result = 'entered'", [ticket])).rows[0].n));
const attempts = (ticket: string) => db(async (c) => Number((await c.query("select count(*) n from check_ins where ticket_id = $1", [ticket])).rows[0].n));
const allCheckIns = () => db(async (c) => Number((await c.query("select count(*) n from check_ins")).rows[0].n));

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill("tudor@nocturne.demo.test");
  await page.getByLabel("Password").fill(PASSWORD);
  await Promise.all([
    page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.startsWith("/login")),
    page.getByRole("button", { name: "Sign in" }).click(),
  ]);
  await expect(page).toHaveURL(/\/door\/[0-9a-f-]{36}/);
}

/**
 * Playwright sets browser flags per LAUNCH, not per context, so each camera test starts a Chromium of its own, with the video file as its camera and
 * the camera-permission prompt answered automatically. The shared browser of the other tests is never changed.
 */
async function cameraBrowser(video: string, baseURL: string): Promise<{ browser: Browser; ctx: BrowserContext }> {
  const browser = await chromium.launch({ args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", `--use-file-for-fake-video-capture=${video}`] });
  const ctx = await browser.newContext({ baseURL, permissions: ["camera"], viewport: { width: 390, height: 844 } });
  return { browser, ctx };
}

mkdirSync(DIR, { recursive: true });

test.describe("Door camera", () => {
  test("a ticket QR in front of the camera admits the guest ONCE, however long the phone is held up", async ({ baseURL }) => {
    const t = await freshTicket();
    const video = join(DIR, "ticket.y4m");
    writeQrVideo(video, await mint(t.id, t.event_id, t.credential_version), { frames: 150 });   // 10 seconds of the same code
    const { browser, ctx } = await cameraBrowser(video, baseURL!);
    try {
      const page = await ctx.newPage();
      await login(page);
      const before = await page.getByText(/ inside$/).first().innerText();

      await page.getByRole("button", { name: "Scan with the camera" }).click();
      await expect(page.getByRole("alert").filter({ hasText: "Valid" })).toBeVisible({ timeout: 20_000 });
      await page.getByRole("button", { name: "Next" }).click();
      await expect(page.getByText(/ inside$/).first()).not.toHaveText(before);

      // the guest keeps the phone up for several more seconds: no second check, no "Already entered"
      await page.waitForTimeout(6_000);
      await expect(page.getByRole("alert").filter({ hasText: "Already entered" })).toHaveCount(0);
      expect(await entries(t.id)).toBe(1);
      expect(await attempts(t.id)).toBe(1);
    } finally { await ctx.close(); await browser.close(); }
  });

  test("a QR that is not a ticket is ignored: nothing is sent, nothing is recorded, nothing is shown", async ({ baseURL }) => {
    const video = join(DIR, "menu.y4m");
    writeQrVideo(video, "https://example.com/menu", { frames: 60 });
    const { browser, ctx } = await cameraBrowser(video, baseURL!);
    try {
      const page = await ctx.newPage();
      const posts: string[] = [];
      page.on("request", (r) => { if (r.url().includes("/api/checkin")) posts.push(r.url()); });
      await login(page);
      const before = await allCheckIns();
      await page.getByRole("button", { name: "Scan with the camera" }).click();
      await expect(page.getByLabel("Camera view")).toBeVisible();
      await page.waitForTimeout(4_000);
      expect(posts).toEqual([]);
      expect(await allCheckIns()).toBe(before);
      await expect(page.getByRole("alert").filter({ hasText: /Valid|Already|Refunded|Wrong|expired|Invalid|not open/ })).toHaveCount(0);
    } finally { await ctx.close(); await browser.close(); }
  });

  test("the camera switches off on request, and when the Door goes to Lookup", async ({ baseURL }) => {
    const video = join(DIR, "blank.y4m");
    writeQrVideo(video, "x", { frames: 30, blank: true });
    const { browser, ctx } = await cameraBrowser(video, baseURL!);
    try {
      const page = await ctx.newPage();
      await login(page);
      const live = () => page.evaluate(() => [...document.querySelectorAll("video")].some((v) => (v.srcObject as MediaStream | null)?.getTracks().some((t) => t.readyState === "live")));
      await page.getByRole("button", { name: "Scan with the camera" }).click();
      await expect(page.getByLabel("Camera view")).toBeVisible();
      await expect.poll(live).toBe(true);
      await page.getByRole("button", { name: "Turn the camera off" }).click();
      await expect(page.getByLabel("Camera view")).toHaveCount(0);
      await expect.poll(live).toBe(false);

      await page.getByRole("button", { name: "Scan with the camera" }).click();
      await expect.poll(live).toBe(true);
      await page.getByRole("tab", { name: "Lookup" }).click();
      await expect.poll(live).toBe(false);          // leaving the Scan tab must release the camera
    } finally { await ctx.close(); await browser.close(); }
  });

  test("when the camera is refused, the Door says so plainly and the paste field still works", async ({ page }) => {
    await page.addInitScript(() => { navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException("denied", "NotAllowedError")); });
    await login(page);
    await page.getByRole("button", { name: "Scan with the camera" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Camera access was blocked" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Scan with the camera" })).toBeVisible();
    await expect(page.getByLabel("Ticket code")).toBeVisible();
  });
});
