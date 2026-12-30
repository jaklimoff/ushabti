import { expect, type Browser, type Page } from "@playwright/test";
import {
  addMember,
  createProject,
  gotoSettings,
  letterTo,
  register,
  signIn,
  test,
  unique,
} from "./helpers";
import { smtpReceiver, type SmtpReceiver } from "../src/lib/__tests__/smtp";

const smtpPort = Number(process.env.USHABTI_TEST_SMTP_PORT) || 0;

/* The server Playwright starts has mail and USHABTI_URL, so there a dead link
   points at "Forgot password?" instead of an admin. */
const DEAD = process.env.USHABTI_TEST_SMTP_PORT
  ? "This link does not work any more. Ask for a new one with Forgot password? on the sign-in page."
  : "This link does not work any more. Ask an admin of your project for a new one.";

/**
 * Presses Reset password on the member's row, answers the question, and
 * answers the link. With mail on the screen never shows it, so it is read
 * from the member's mailbox; with mail off it is read from the screen.
 *
 * `previous` is the link the row is already showing, if any: the box is on
 * screen before the answer comes back, so without waiting for the text to
 * change this reads the old link and calls it the new one.
 */
async function makeLink(
  page: Page,
  mail: SmtpReceiver | null,
  email: string,
  previous?: string,
): Promise<string> {
  await page.getByRole("button", { name: "Reset password" }).click();
  await page.getByRole("button", { name: "Yes, make a link" }).click();
  const box = page.getByTestId("reset-link");
  await expect(box).toContainText("It works once, for 24 hours.");
  if (mail) {
    await expect(box).toContainText(`Emailed to ${email}.`);
    await expect(box.locator("code")).toHaveCount(0);
    /* Adding the member mailed them an invite first, so a letter without a
       reset link is passed over. */
    for (;;) {
      const letter = await letterTo(mail, email);
      const link = /(https?:\/\/\S+\/reset\/ushr_\S+)/.exec(letter.text);
      if (link) return link[1];
    }
  }
  const code = box.locator("code");
  if (previous) await expect(code).not.toHaveText(previous);
  return (await code.innerText()).trim();
}

/**
 * A browser of its own, from an address of its own.
 *
 * A dead link is counted against the calling address, on the page as well as
 * on the route. Every other test signs in from 127.0.0.1 and never fails, so
 * the suite never meets the limit. This one spends four of the ten tries —
 * three dead pages and one dead call — which is why it must not spend them
 * where anybody else is counting.
 *
 * The address is made here, inside the test, so every run and every retry
 * takes a fresh one. Two retries on one address would be twelve failures
 * against `TRIES = 10`, and a correct build would fail on the third go.
 */
async function guesser(browser: Browser): Promise<Page> {
  const context = await browser.newContext({
    extraHTTPHeaders: { "x-forwarded-for": unique("198.51.100") },
  });
  return context.newPage();
}

/**
 * How many things on the page a person could use. Asked of the document and
 * not through a locator, which reaches into shadow roots: the dev server
 * draws its own button in one, and the page under test has no say in it.
 */
function controls(page: Page): Promise<number> {
  return page.evaluate(() => document.querySelectorAll("form, input, button").length);
}

/* The rows a link leaves and the feed's record of it are `account-route.test.ts`. */
test.describe("A forgotten password", () => {
  /** The mailbox the links arrive in, when the server mails. */
  let mail: SmtpReceiver | null = null;

  test.beforeEach(async () => {
    mail = smtpPort ? await smtpReceiver(smtpPort) : null;
  });

  test.afterEach(async () => {
    await mail?.stop();
  });

  test("the owner makes a link, it works once, and the new password signs in", async ({
    page,
    browser,
  }, testInfo) => {
    /* A send spends a try of the calling address, as in `mail.spec.ts`: an
       address of its own keeps the rest of the suite's sends out of the count. */
    await page.setExtraHTTPHeaders({ "x-forwarded-for": unique("198.51.100") });

    /* The person who forgot. They keep a browser that is still signed in, so
       the test can watch that session end. */
    const theirs = await browser.newContext();
    const them = await theirs.newPage();
    const member = await register(them, "Ada Lovelace");

    await register(page, "Owner Person");
    const projectName = unique("Reset");
    const projectId = await createProject(page, projectName);
    await addMember(page, projectId, them, member.email);
    await gotoSettings(page, projectId, "people");
    await expect(page.getByText("Ada Lovelace")).toBeVisible();

    // One row offers it: never the owner's own, where /account is the answer.
    await expect(page.getByRole("button", { name: "Reset password" })).toHaveCount(1);

    // The row asks before it hands out access to somebody's account.
    await page.getByRole("button", { name: "Reset password" }).click();
    await expect(
      page.getByText(
        mail ? /Email Ada Lovelace a reset link\?/ : /Make a reset link for Ada Lovelace\?/,
      ),
    ).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();
    const first = await makeLink(page, mail, member.email);
    expect(first).toContain("/reset/ushr_");

    // A second link for the same person puts the first one out of use.
    const second = await makeLink(page, mail, member.email, first);

    const stranger = await guesser(browser);
    await stranger.goto(first);
    await expect(stranger.getByTestId("reset-dead")).toHaveText(DEAD);

    /* The route says so too, and not only the page. Nothing in a browser can
       reach it with a dead link, so this asks it directly: the update that
       spends a link is the rule, and a superseded one fails it. */
    const refused = await stranger.request.post("/api/auth/reset", {
      data: { token: first.split("/reset/")[1], password: "not-this-one" },
    });
    expect(refused.status()).toBe(400);
    expect(((await refused.json()) as { error: string }).error).toBe(DEAD);

    // Another browser: a link is sent by hand and opened wherever it lands.
    const fresh = await browser.newContext();
    const other = await fresh.newPage();
    await other.goto(second);
    await other.getByLabel("Your new password").fill("a-second-secret");
    await other.getByRole("button", { name: "Set the password" }).click();
    await other.waitForURL("**/projects");
    await expect(other.getByText(projectName)).toBeVisible();

    // The session they left behind is over.
    await them.goto("/projects");
    /* Sign in sends them back to the page they asked for. */
    await them.waitForURL((url) => url.pathname === "/login");
    expect(new URL(them.url()).searchParams.get("next")).toBe("/projects");

    /* The link is spent. One sentence, no form and no field, and nothing that
       says whether an account exists. Back to sign in is the one way on: it
       is the same for every token, so it says nothing about any account. */
    await stranger.goto(second);
    await expect(stranger.getByTestId("reset-dead")).toHaveText(DEAD);
    expect(await controls(stranger)).toBe(0);
    await expect(stranger.getByRole("link", { name: "Back to sign in" })).toHaveAttribute(
      "href",
      "/login",
    );

    // An invented token reads exactly the same.
    await stranger.goto("/reset/ushr_nothing-was-ever-made-with-this");
    await expect(stranger.getByTestId("reset-dead")).toHaveText(DEAD);
    expect(await controls(stranger)).toBe(0);
    await expect(stranger.getByRole("link", { name: "Back to sign in" })).toBeVisible();
    await stranger.screenshot({ path: testInfo.outputPath("seen-reset-dead.png") });

    // And the new password is the password now.
    await signIn(them, { ...member, password: "a-second-secret" });
    await expect(them.getByText(projectName)).toBeVisible();

    await theirs.close();
    await fresh.close();
    await stranger.context().close();
  });
});
