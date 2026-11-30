import { expect, test } from "@playwright/test";

/** The scheduled-job endpoints over real HTTP: closed to everyone without the secret, open to the scheduler with it. */
const SECRET = process.env.CRON_SECRET ?? "";
const JOBS = ["expire-holds", "retry-refunds", "reconcile"] as const;

test.describe("internal jobs", () => {
  test("the test environment has a real secret to use", () => {
    expect(SECRET.length).toBeGreaterThanOrEqual(32);
  });

  for (const job of JOBS) {
    test(`/api/internal/${job}: no header, a wrong secret, a near-miss and a non-bearer scheme are all 403 with no data`, async ({ request }) => {
      const url = `/api/internal/${job}`;
      const attempts: Array<Record<string, string>> = [{}, { authorization: "Bearer nope" }, { authorization: `Bearer ${SECRET.slice(0, -1)}` }, { authorization: `Bearer ${SECRET}x` }, { authorization: `Basic ${SECRET}` }, { authorization: SECRET }];
      for (const headers of attempts) {
        for (const method of ["GET", "POST"] as const) {
          const r = method === "GET" ? await request.get(url, { headers }) : await request.post(url, { headers });
          expect(r.status(), `${method} ${JSON.stringify(headers).slice(0, 30)}`).toBe(403);
          const body = await r.json();
          expect(body.ok).toBeUndefined();
          expect(JSON.stringify(body)).not.toContain(SECRET);
        }
      }
    });

    test(`/api/internal/${job}: the right secret works with GET and with POST, and answers with counts only`, async ({ request }) => {
      for (const method of ["GET", "POST"] as const) {
        const headers = { authorization: `Bearer ${SECRET}` };
        const r = method === "GET" ? await request.get(`/api/internal/${job}`, { headers }) : await request.post(`/api/internal/${job}`, { headers });
        expect(r.status()).toBe(200);
        const body = await r.json();
        expect(body.ok).toBe(true);
        for (const v of Object.values(body)) expect(["number", "boolean"]).toContain(typeof v); // counts, never rows
      }
    });
  }

  test("a signed-out visitor is not redirected to the login page: the job route answers for itself", async ({ request }) => {
    const r = await request.get("/api/internal/expire-holds", { maxRedirects: 0 });
    expect(r.status()).toBe(403);
  });

  test("the secret never appears in any page or response a visitor can reach", async ({ page }) => {
    for (const path of ["/", "/explore", "/ask", "/login", "/api/jwks"]) {
      const res = await page.goto(path);
      expect(await res!.text()).not.toContain(SECRET);
    }
  });
});
