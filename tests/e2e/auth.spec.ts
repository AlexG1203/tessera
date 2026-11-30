import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const PASSWORD = "Demo!2026";

/** Submit the login form and wait until the server action has finished (success leaves /login; failure shows the alert). */
async function login(page: Page, email: string, password = PASSWORD, next?: string) {
  await page.goto(next ? `/login?next=${encodeURIComponent(next)}` : "/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await Promise.all([
    page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.startsWith("/login")),
    page.getByRole("button", { name: "Sign in" }).click(),
  ]);
}

test.describe("AUTH — sign in and redirects (AUTH-2)", () => {
  test("a wrong password shows ONE neutral message and keeps the email", async ({ page }) => {
    await login(page, "maya@demo.tessera.test", "not-the-password");
    await expect(page.locator("form [role=alert]")).toContainText("Email or password is incorrect.");
    await expect(page.getByLabel("Email")).toHaveValue("maya@demo.tessera.test");
    await expect(page).toHaveURL(/\/login/);
  });

  test("an unknown email gets the SAME message (no account enumeration)", async ({ page }) => {
    await login(page, "nobody@example.test", "whatever-123");
    await expect(page.locator("form [role=alert]")).toContainText("Email or password is incorrect.");
  });

  test("an attendee lands on the home page and can sign out", async ({ page }) => {
    await login(page, "maya@demo.tessera.test");
    await expect(page).toHaveURL("/");
    await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page.getByRole("link", { name: "Sign in" })).toBeVisible();
  });

  for (const [email, role] of [
    ["dani@nocturne.demo.test", "owner"],
    ["sara@nocturne.demo.test", "manager"],
    ["mihai@nocturne.demo.test", "viewer"],
  ] as const) {
    test(`Studio ${role} (${email}) is sent to /studio`, async ({ page }) => {
      await login(page, email);
      await expect(page).toHaveURL(/\/studio/);
    });
  }

  test("the door lead is sent to the door of their one assigned event", async ({ page }) => {
    await login(page, "tudor@nocturne.demo.test");
    await expect(page).toHaveURL(/\/door\/[0-9a-f-]{36}/);
  });

  test("an explicit safe next wins over the membership default", async ({ page }) => {
    await login(page, "dani@nocturne.demo.test", PASSWORD, "/explore");
    await expect(page).toHaveURL(/\/explore/);
  });

  test("a hostile next is ignored: the user lands on a same-origin page", async ({ page, context }) => {
    await login(page, "maya@demo.tessera.test", PASSWORD, "https://evil.example/phish");
    await expect(page).toHaveURL("/");
    await context.clearCookies(); // sign out without UI so the next login really shows the form
    await login(page, "maya@demo.tessera.test", PASSWORD, "//evil.example");
    await page.waitForLoadState("networkidle");
    expect(new URL(page.url()).origin).toBe("http://localhost:3200");
    await expect(page).toHaveURL("/");
  });

  test("an already signed-in user visiting /login is redirected away", async ({ page }) => {
    await login(page, "maya@demo.tessera.test");
    await expect(page).toHaveURL("/"); // wait for the sign-in to finish: navigating away mid-action would abort it
    await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
    await page.goto("/login");
    await expect(page).toHaveURL("/", { timeout: 15_000 }); // the redirect streams in after the static shell
    await expect(page.getByLabel("Email")).toHaveCount(0);
  });

  test("protected pages bounce a signed-out visitor to /login and return them afterwards", async ({ page }) => {
    await page.goto("/account/tickets");
    await expect(page).toHaveURL(/\/login\?next=%2Faccount%2Ftickets/);
    await page.getByLabel("Email").fill("maya@demo.tessera.test");
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();
    // /account/tickets does not exist yet (built in P2), so assert the redirect target, not the page.
    await page.waitForURL(/\/account\/tickets/);
  });
});

test.describe("AUTH — registration", () => {
  test("shows field errors for empty and invalid input, announced in an alert", async ({ page }) => {
    await page.goto("/register");
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("form [role=alert]")).toContainText("Check the fields below.");
    await expect(page.getByText("Enter your name (at least 2 characters).").first()).toBeVisible();
    await expect(page.getByText("Enter a valid email address.").first()).toBeVisible();
    await expect(page.getByText("Use at least 8 characters.").first()).toBeVisible();
    await expect(page.getByLabel("Email")).toHaveAttribute("aria-invalid", "true");
  });

  test("a short password is refused with a specific message", async ({ page }) => {
    await page.goto("/register");
    await page.getByLabel("Your name").fill("Test Person");
    await page.getByLabel("Email").fill(`e2e-${Date.now()}@example.test`);
    await page.getByLabel("Password").fill("short");
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByText("Use at least 8 characters.").first()).toBeVisible();
  });

  test("a new attendee can register and is signed in with NO organizer or door access", async ({ page }) => {
    const email = `e2e-${Date.now()}@example.test`;
    await page.goto("/register");
    await page.getByLabel("Your name").fill("E2E Person");
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill("a-long-password-123");
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page).toHaveURL("/");
    await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
    // there is no way to become an organizer by registering: Studio is closed to them
    // With Cache Components the page streams first, so the HTTP status stays 200 (documented Next behaviour); what matters is
    // that the person sees the plain not-found page and none of Studio.
    await page.goto("/studio");
    await expect(page.getByRole("heading", { name: "We could not find that page." })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Studio" })).toHaveCount(0);
  });
});

test.describe("AUTH — accessibility (T18, key pages)", () => {
  for (const path of ["/login", "/register", "/"]) {
    test(`${path} has no serious or critical axe violations`, async ({ page }) => {
      await page.goto(path);
      await page.waitForLoadState("networkidle");
      const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
      const bad = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
      expect(bad.map((v) => `${v.id}: ${v.help} (${v.nodes.length} nodes)`)).toEqual([]);
    });
  }

  test("the form is fully keyboard operable: tab order reaches the button and Enter submits", async ({ page }) => {
    await page.goto("/login");
    await page.getByLabel("Email").click();
    await page.keyboard.type("maya@demo.tessera.test");
    await page.keyboard.press("Tab");
    await page.keyboard.type(PASSWORD);
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL("/");
  });

  test("the focus ring is visible on keyboard focus", async ({ page }) => {
    await page.goto("/login");
    await page.keyboard.press("Tab"); // skip link
    await page.keyboard.press("Tab");
    const outline = await page.evaluate(() => {
      const s = getComputedStyle(document.activeElement as Element);
      return { style: s.outlineStyle, width: s.outlineWidth };
    });
    expect(outline.style).not.toBe("none");
    expect(parseFloat(outline.width)).toBeGreaterThanOrEqual(2);
  });
});

test.describe("AUTH — session cookie security", () => {
  test("the session cookie is httpOnly (invisible to injected scripts), SameSite=Lax, and the session still works", async ({ page, context }) => {
    await login(page, "maya@demo.tessera.test");
    await expect(page).toHaveURL("/");
    await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();

    const auth = (await context.cookies()).filter((c) => c.name.startsWith("sb-"));
    expect(auth.length).toBeGreaterThan(0);
    for (const c of auth) {
      expect(c.httpOnly, `${c.name} must be httpOnly`).toBe(true);
      expect(c.sameSite, `${c.name} must be Lax`).toBe("Lax");
    }
    // What an XSS payload could read: no auth cookie, and nothing token-shaped in storage either.
    const visible = await page.evaluate(() => ({ cookie: document.cookie, local: JSON.stringify({ ...localStorage }), session: JSON.stringify({ ...sessionStorage }) }));
    expect(visible.cookie).not.toMatch(/sb-.*auth-token/);
    expect(visible.local).not.toMatch(/access_token|refresh_token/);
    expect(visible.session).not.toMatch(/access_token|refresh_token/);

    // The session survives a reload and a protected-route visit: the proxy refreshes it server-side.
    await page.reload();
    await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
    await page.goto("/account/tickets");
    await expect(page).not.toHaveURL(/\/login/);
  });
});
