# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: auth.spec.ts >> AUTH — accessibility (T18, key pages) >> the form is fully keyboard operable: tab order reaches the button and Enter submits
- Location: tests\e2e\auth.spec.ts:135:3

# Error details

```
Error: expect(page).toHaveURL(expected) failed

Expected: "http://localhost:3200/"
Received: "http://localhost:3200/login"
Timeout:  10000ms

Call log:
  - Expect "toHaveURL" with timeout 10000ms
    23 × locator resolved to <html lang="en" class="_68lIdG_variable On7J0G_variable FlyLvG_variable h-full antialiased">…</html>
       - unexpected value "http://localhost:3200/login"

```

```yaml
- link "Skip to content":
  - /url: "#main"
- text: Prototype · fictional events and data · Demo
- banner:
  - link "tessera":
    - /url: /
  - navigation "Primary":
    - link "Explore":
      - /url: /explore
    - link "Ask":
      - /url: /ask
    - link "Sign in":
      - /url: /login
- main:
  - heading "Sign in" [level=1]
  - paragraph: Welcome back. Pick up where you left off.
  - alert:
    - paragraph: Email or password is incorrect.
  - text: Email
  - textbox "Email": maya@demo.tessera.test
  - text: Password
  - textbox "Password"
  - button "Sign in"
  - paragraph:
    - text: New to Tessera?
    - link "Create an account":
      - /url: /register
  - group: Demo accounts (prototype only)
- contentinfo: Tessera — a prototype by EPS · Fictional events and data
- alert
```

# Test source

```ts
  42  |   ] as const) {
  43  |     test(`Studio ${role} (${email}) is sent to /studio`, async ({ page }) => {
  44  |       await login(page, email);
  45  |       await expect(page).toHaveURL(/\/studio/);
  46  |     });
  47  |   }
  48  | 
  49  |   test("the door lead is sent to the door of their one assigned event", async ({ page }) => {
  50  |     await login(page, "tudor@nocturne.demo.test");
  51  |     await expect(page).toHaveURL(/\/door\/[0-9a-f-]{36}/);
  52  |   });
  53  | 
  54  |   test("an explicit safe next wins over the membership default", async ({ page }) => {
  55  |     await login(page, "dani@nocturne.demo.test", PASSWORD, "/explore");
  56  |     await expect(page).toHaveURL(/\/explore/);
  57  |   });
  58  | 
  59  |   test("a hostile next is ignored: the user lands on a same-origin page", async ({ page, context }) => {
  60  |     await login(page, "maya@demo.tessera.test", PASSWORD, "https://evil.example/phish");
  61  |     await expect(page).toHaveURL("/");
  62  |     await context.clearCookies(); // sign out without UI so the next login really shows the form
  63  |     await login(page, "maya@demo.tessera.test", PASSWORD, "//evil.example");
  64  |     await page.waitForLoadState("networkidle");
  65  |     expect(new URL(page.url()).origin).toBe("http://localhost:3200");
  66  |     await expect(page).toHaveURL("/");
  67  |   });
  68  | 
  69  |   test("an already signed-in user visiting /login is redirected away", async ({ page }) => {
  70  |     await login(page, "maya@demo.tessera.test");
  71  |     await expect(page).toHaveURL("/"); // wait for the sign-in to finish: navigating away mid-action would abort it
  72  |     await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
  73  |     await page.goto("/login");
  74  |     await expect(page).toHaveURL("/", { timeout: 15_000 }); // the redirect streams in after the static shell
  75  |     await expect(page.getByLabel("Email")).toHaveCount(0);
  76  |   });
  77  | 
  78  |   test("protected pages bounce a signed-out visitor to /login and return them afterwards", async ({ page }) => {
  79  |     await page.goto("/account/tickets");
  80  |     await expect(page).toHaveURL(/\/login\?next=%2Faccount%2Ftickets/);
  81  |     await page.getByLabel("Email").fill("maya@demo.tessera.test");
  82  |     await page.getByLabel("Password").fill(PASSWORD);
  83  |     await page.getByRole("button", { name: "Sign in" }).click();
  84  |     // /account/tickets does not exist yet (built in P2), so assert the redirect target, not the page.
  85  |     await page.waitForURL(/\/account\/tickets/);
  86  |   });
  87  | });
  88  | 
  89  | test.describe("AUTH — registration", () => {
  90  |   test("shows field errors for empty and invalid input, announced in an alert", async ({ page }) => {
  91  |     await page.goto("/register");
  92  |     await page.getByRole("button", { name: "Create account" }).click();
  93  |     await expect(page.locator("form [role=alert]")).toContainText("Check the fields below.");
  94  |     await expect(page.getByText("Enter your name (at least 2 characters).").first()).toBeVisible();
  95  |     await expect(page.getByText("Enter a valid email address.").first()).toBeVisible();
  96  |     await expect(page.getByText("Use at least 8 characters.").first()).toBeVisible();
  97  |     await expect(page.getByLabel("Email")).toHaveAttribute("aria-invalid", "true");
  98  |   });
  99  | 
  100 |   test("a short password is refused with a specific message", async ({ page }) => {
  101 |     await page.goto("/register");
  102 |     await page.getByLabel("Your name").fill("Test Person");
  103 |     await page.getByLabel("Email").fill(`e2e-${Date.now()}@example.test`);
  104 |     await page.getByLabel("Password").fill("short");
  105 |     await page.getByRole("button", { name: "Create account" }).click();
  106 |     await expect(page.getByText("Use at least 8 characters.").first()).toBeVisible();
  107 |   });
  108 | 
  109 |   test("a new attendee can register and is signed in with NO organizer or door access", async ({ page }) => {
  110 |     const email = `e2e-${Date.now()}@example.test`;
  111 |     await page.goto("/register");
  112 |     await page.getByLabel("Your name").fill("E2E Person");
  113 |     await page.getByLabel("Email").fill(email);
  114 |     await page.getByLabel("Password").fill("a-long-password-123");
  115 |     await page.getByRole("button", { name: "Create account" }).click();
  116 |     await expect(page).toHaveURL("/");
  117 |     await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
  118 |     // there is no way to become an organizer by registering: Studio is closed to them
  119 |     const res = await page.goto("/studio");
  120 |     expect(res?.status()).toBe(404);
  121 |   });
  122 | });
  123 | 
  124 | test.describe("AUTH — accessibility (T18, key pages)", () => {
  125 |   for (const path of ["/login", "/register", "/"]) {
  126 |     test(`${path} has no serious or critical axe violations`, async ({ page }) => {
  127 |       await page.goto(path);
  128 |       await page.waitForLoadState("networkidle");
  129 |       const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  130 |       const bad = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  131 |       expect(bad.map((v) => `${v.id}: ${v.help} (${v.nodes.length} nodes)`)).toEqual([]);
  132 |     });
  133 |   }
  134 | 
  135 |   test("the form is fully keyboard operable: tab order reaches the button and Enter submits", async ({ page }) => {
  136 |     await page.goto("/login");
  137 |     await page.getByLabel("Email").click();
  138 |     await page.keyboard.type("maya@demo.tessera.test");
  139 |     await page.keyboard.press("Tab");
  140 |     await page.keyboard.type(PASSWORD);
  141 |     await page.keyboard.press("Enter");
> 142 |     await expect(page).toHaveURL("/");
      |                        ^ Error: expect(page).toHaveURL(expected) failed
  143 |   });
  144 | 
  145 |   test("the focus ring is visible on keyboard focus", async ({ page }) => {
  146 |     await page.goto("/login");
  147 |     await page.keyboard.press("Tab"); // skip link
  148 |     await page.keyboard.press("Tab");
  149 |     const outline = await page.evaluate(() => {
  150 |       const s = getComputedStyle(document.activeElement as Element);
  151 |       return { style: s.outlineStyle, width: s.outlineWidth };
  152 |     });
  153 |     expect(outline.style).not.toBe("none");
  154 |     expect(parseFloat(outline.width)).toBeGreaterThanOrEqual(2);
  155 |   });
  156 | });
  157 | 
  158 | test.describe("AUTH — session cookie security", () => {
  159 |   test("the session cookie is httpOnly (invisible to injected scripts), SameSite=Lax, and the session still works", async ({ page, context }) => {
  160 |     await login(page, "maya@demo.tessera.test");
  161 |     await expect(page).toHaveURL("/");
  162 |     await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
  163 | 
  164 |     const auth = (await context.cookies()).filter((c) => c.name.startsWith("sb-"));
  165 |     expect(auth.length).toBeGreaterThan(0);
  166 |     for (const c of auth) {
  167 |       expect(c.httpOnly, `${c.name} must be httpOnly`).toBe(true);
  168 |       expect(c.sameSite, `${c.name} must be Lax`).toBe("Lax");
  169 |     }
  170 |     // What an XSS payload could read: no auth cookie, and nothing token-shaped in storage either.
  171 |     const visible = await page.evaluate(() => ({ cookie: document.cookie, local: JSON.stringify({ ...localStorage }), session: JSON.stringify({ ...sessionStorage }) }));
  172 |     expect(visible.cookie).not.toMatch(/sb-.*auth-token/);
  173 |     expect(visible.local).not.toMatch(/access_token|refresh_token/);
  174 |     expect(visible.session).not.toMatch(/access_token|refresh_token/);
  175 | 
  176 |     // The session survives a reload and a protected-route visit: the proxy refreshes it server-side.
  177 |     await page.reload();
  178 |     await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
  179 |     await page.goto("/account/tickets");
  180 |     await expect(page).not.toHaveURL(/\/login/);
  181 |   });
  182 | });
  183 | 
```