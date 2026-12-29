import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { expect } from "@playwright/test";
import { register, signIn, test, unique } from "./helpers";

const run = promisify(execFile);

const DEAD = process.env.USHABTI_TEST_SMTP_PORT
  ? "This link does not work any more. Ask for a new one with Forgot password? on the sign-in page."
  : "This link does not work any more. Ask an admin of your project for a new one.";

/**
 * `node scripts/reset-password.mjs`, as whoever runs the server types it, on
 * the database the server under test reads. Nothing on the web may make a
 * link for a sole owner without mail; this does, and the reset page opens it
 * as it opens a link from Settings.
 */
async function command(email: string, baseURL: string) {
  return run(process.execPath, ["scripts/reset-password.mjs", email], {
    env: {
      ...process.env,
      DATABASE_URL: process.env.DATABASE_URL ?? "postgres://ushabti:ushabti@localhost:5435/ushabti",
      USHABTI_URL: baseURL,
    },
  });
}

test.describe("A reset link from the server's command line", () => {
  test("sets a new password once, and a second use is refused", async ({
    page,
    browser,
    baseURL,
  }, testInfo) => {
    // The owner of a board of their own, who keeps a browser signed in.
    const theirs = await browser.newContext();
    const them = await theirs.newPage();
    const owner = await register(them, "Ada Lovelace");

    const { stdout } = await command(`  ${owner.email.toUpperCase()} `, baseURL!);
    expect(stdout).toContain(`A reset link for Ada Lovelace <${owner.email}>:`);
    expect(stdout).toContain("It works once, for 24 hours.");
    expect(stdout).toContain("The old password works until the link is used.");
    expect(stdout).not.toContain("USHABTI_URL is not set");
    const link = /(https?:\/\/\S+\/reset\/ushr_\S+)/.exec(stdout)?.[1];
    expect(link?.startsWith(`${baseURL}/reset/ushr_`)).toBe(true);

    // An email nobody uses is named, and exits with 1.
    const nobody = `${unique("nobody")}@example.com`;
    const refused = await command(nobody, baseURL!).catch(
      (error: { code: number; stderr: string }) => error,
    );
    expect(refused).toMatchObject({ code: 1, stderr: `No account uses ${nobody}.\n` });

    await page.goto(link!);
    await page.getByLabel("Your new password").fill("a-second-secret");
    await page.getByRole("button", { name: "Set the password" }).click();
    await page.waitForURL("**/projects");

    // The session they left behind is over.
    await them.goto("/projects");
    await them.waitForURL((url) => url.pathname === "/login");

    // The link is spent, from an address of its own: a dead link is counted.
    const stranger = await browser.newContext({
      extraHTTPHeaders: { "x-forwarded-for": unique("198.51.100") },
    });
    const again = await stranger.newPage();
    await again.goto(link!);
    await expect(again.getByTestId("reset-dead")).toHaveText(DEAD);
    const twice = await again.request.post("/api/auth/reset", {
      data: { token: link!.split("/reset/")[1], password: "not-this-one" },
    });
    expect(twice.status()).toBe(400);
    await again.screenshot({ path: testInfo.outputPath("seen-reset-command-spent.png") });

    // And the new password is the password now.
    await signIn(them, { ...owner, password: "a-second-secret" });
    await expect(them).toHaveURL(/\/projects/);

    await theirs.close();
    await stranger.close();
  });
});
