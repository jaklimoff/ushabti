import { expect, test } from "@playwright/test";
import { addTask, card, createProject, register, unique } from "./helpers";

/*
 * A board whose session ran out used to read again for ever: the screen held
 * a stale board and every write failed with nothing to say why. Now its read
 * sends the person to sign in, and the sign-in brings them back.
 */

test("a board whose session ran out goes to sign in, and back after", async ({
  page,
  browser,
}, testInfo) => {
  const account = await register(page);
  const projectId = await createProject(page, unique("Signed out"));
  await addTask(page, "Todo", "Kept work");
  const open = new URL(page.url());

  // Another tab of the same person keeps its session.
  const elsewhere = await browser.newContext({ storageState: await page.context().storageState() });
  const other = await elsewhere.newPage();
  await other.goto(`/p/${projectId}`);

  // The session of this tab ends, as a sign-out in another browser ends it.
  await page.context().clearCookies();

  // A change elsewhere rings this board, and its read meets the 401.
  await addTask(other, "Todo", "Rang the board");
  await elsewhere.close();

  await page.waitForURL(/\/login\?next=/);
  const next = new URL(page.url()).searchParams.get("next");
  expect(next).toBe(`${open.pathname}${open.search}`);
  await page.screenshot({ path: testInfo.outputPath("seen-signed-out-login.png") });

  await page.getByPlaceholder("you@example.com").fill(account.email);
  await page.getByLabel("Your password").fill(account.password);
  await page.getByRole("button", { name: "Sign in" }).click();

  await page.waitForURL((url) => `${url.pathname}${url.search}` === next);
  expect(new URL(page.url()).pathname).toBe(`/p/${projectId}`);
  await expect(card(page, "Rang the board")).toBeVisible();
});

test("a board opened with no session carries the task and view to sign in", async ({ page }) => {
  const account = await register(page);
  const projectId = await createProject(page, unique("No session"));
  await page.context().clearCookies();

  await page.goto(`/p/${projectId}?task=X-1`);
  await page.waitForURL(/\/login\?next=/);
  expect(new URL(page.url()).searchParams.get("next")).toBe(`/p/${projectId}?task=X-1`);

  await page.getByPlaceholder("you@example.com").fill(account.email);
  await page.getByLabel("Your password").fill(account.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL(new RegExp(`/p/${projectId}\\?task=X-1$`));
});

test("the Inbox opened with no session comes back to the Inbox after sign in", async ({
  page,
}, testInfo) => {
  const account = await register(page);
  await page.context().clearCookies();

  await page.goto("/inbox");
  await page.waitForURL(/\/login\?next=/);
  expect(new URL(page.url()).searchParams.get("next")).toBe("/inbox");

  await page.getByPlaceholder("you@example.com").fill(account.email);
  await page.getByLabel("Your password").fill(account.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => url.pathname === "/inbox");
  await page.screenshot({ path: testInfo.outputPath("seen-inbox-after-sign-in.png") });
});

test("an off-board page opened with no session carries its own path to sign in", async ({
  page,
}) => {
  await register(page);
  const projectId = await createProject(page, unique("Off board"));
  await page.context().clearCookies();

  for (const path of [
    "/account",
    "/projects",
    "/lists/new",
    `/p/${projectId}/archived`,
    `/p/${projectId}/changelog?shown=40`,
  ]) {
    await page.goto(path);
    await page.waitForURL(/\/login\?next=/);
    expect(new URL(page.url()).searchParams.get("next")).toBe(path);
  }
});
