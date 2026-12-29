import { expect } from "@playwright/test";
import { test } from "./helpers";

/*
 * A production board sets its session cookie Secure, and a browser drops it
 * on plain http anywhere but localhost. The sign-in then lands back on the
 * form with nothing said, so the form says why. A name the browser resolves
 * to this machine stands in for a LAN address: a bare IP is refused by
 * playwright.config.ts, and the browser treats this name as it would one.
 */
const LAN = "board-on-the-lan.test";
const NOTICE =
  "A sign-in cannot stay on plain http: the browser drops it. Open this board over https instead.";

test.use({ launchOptions: { args: [`--host-resolver-rules=MAP ${LAN} 127.0.0.1`] } });

function onLan(baseURL: string | undefined, path: string): string {
  const url = new URL(path, baseURL);
  url.hostname = LAN;
  return url.toString();
}

test.describe("Signing in over plain http", () => {
  // The development server sets no Secure, so there is nothing to warn of.
  // eslint-disable-next-line playwright/no-skipped-test -- only a production build sets Secure
  test.skip(!process.env.CI, "only a production build sets the cookie Secure");

  test("the sign-in and sign-up forms say to use https on a LAN address", async ({
    page,
    baseURL,
  }, testInfo) => {
    await page.goto(onLan(baseURL, "/login"));
    await expect(page.getByText(NOTICE)).toBeVisible();
    await expect(page.getByLabel("Your email")).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("seen-login-on-lan.png") });

    await page.goto(onLan(baseURL, "/register"));
    await expect(page.getByText(NOTICE)).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("seen-register-on-lan.png") });
  });

  test("on localhost nothing is said", async ({ page }) => {
    for (const path of ["/login", "/register"]) {
      await page.goto(path);
      await expect(page.getByLabel("Your email")).toBeVisible();
      await expect(page.getByText(NOTICE)).toHaveCount(0);
    }
  });
});
