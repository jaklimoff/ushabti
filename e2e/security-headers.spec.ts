import { expect, test } from "@playwright/test";
import { createProject, register, signIn, unique } from "./helpers";

const EXPECTED = {
  "content-security-policy":
    "frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'",
  "x-frame-options": "DENY",
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "permissions-policy": "camera=(), microphone=(), geolocation=()",
};

/* The protective headers ride on every page and route, and none of them stops
   a person signing up, signing in or opening a board. A CSP the browser
   refused would print a violation on the console, so the test listens. */
test("every answer carries the protective headers, and sign-in and the board still work", async ({
  page,
}, testInfo) => {
  await page.context().setExtraHTTPHeaders({ "x-forwarded-for": unique("198.51.100") });
  const violations: string[] = [];
  page.on("console", (msg) => {
    if (/Content Security Policy|Refused to/i.test(msg.text())) violations.push(msg.text());
  });

  const login = await page.goto("/login");
  for (const [name, value] of Object.entries(EXPECTED)) {
    expect(login!.headers()[name]).toBe(value);
  }
  const api = await page.request.get("/api/health");
  for (const [name, value] of Object.entries(EXPECTED)) {
    expect(api.headers()[name]).toBe(value);
  }

  const account = await register(page);
  await page.context().clearCookies();
  await signIn(page, account);
  await createProject(page, "Headers");
  await page.screenshot({ path: testInfo.outputPath("seen-board.png") });
  expect(violations).toEqual([]);
});

test("a password change refuses the eleventh wrong guess with Retry-After", async ({ page }) => {
  await page.context().setExtraHTTPHeaders({ "x-forwarded-for": unique("198.51.100") });
  await register(page);
  for (let i = 0; i < 10; i += 1) {
    const res = await page.request.post("/api/auth/password", {
      data: { current: "not the password", next: "a new password" },
    });
    expect(res.status()).toBe(403);
  }
  const res = await page.request.post("/api/auth/password", {
    data: { current: "ushabti-secret", next: "a new password" },
  });
  expect(res.status()).toBe(429);
  expect(Number(res.headers()["retry-after"])).toBeGreaterThan(0);
});
