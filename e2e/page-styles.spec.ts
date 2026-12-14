import { expect, test, type Page } from "@playwright/test";
import { addTask, createProject, register, unique } from "./helpers";

/* USH-653: the sign-in pages and Home draw nothing of the board, so they must
   not wait on its stylesheet. The board's class names are hashed, so the
   prefix is read off a column the board drew, and every sheet a page links
   is fetched and searched for it. */

async function sheetsOf(page: Page): Promise<{ href: string; css: string }[]> {
  const hrefs = await page
    .locator('link[rel="stylesheet"]')
    .evaluateAll((links) => links.map((l) => (l as HTMLLinkElement).href));
  return Promise.all(
    hrefs.map(async (href) => ({ href, css: await (await page.request.get(href)).text() })),
  );
}

test("the sign-in pages and Home load no board stylesheet", async ({ page, browser }, testInfo) => {
  await register(page);
  const name = unique("Styles");
  const projectId = await createProject(page, name);
  await page.goto(`/p/${projectId}`);
  const column = page.getByTestId("column").first();
  await expect(column).toBeVisible();
  const prefix = await column.evaluate((el) => {
    const name = [...el.classList].find((c) => c.endsWith("_column"));
    return name ? name.slice(0, -"column".length) : null;
  });
  expect(prefix).toBeTruthy();
  const boardSheets = await sheetsOf(page);
  expect(boardSheets.some((s) => s.css.includes(`.${prefix}column`))).toBe(true);

  await addTask(page, "Todo", "Gone to the drawer");
  await page.getByRole("button", { name: "Task menu" }).click();
  await page.getByTestId("archive-task").click();
  await expect(page.getByTestId("archived-row")).toBeVisible();
  await page.goto(`/p/${projectId}/archived`);
  // A streamed row is counted while React still holds it hidden, so wait
  // until the page itself is drawn: its sheets are its own now.
  await expect(page.getByRole("heading", { name: "Archived", level: 1 })).toBeVisible();
  await expect(page.getByTestId("archive-row")).toBeVisible();
  await expect(page.getByTestId("archive-row")).toContainText("Gone to the drawer");
  await page.screenshot({ path: testInfo.outputPath("seen-archived.png") });

  await page.goto("/projects");
  await expect(page.getByTestId("project-card").filter({ hasText: name })).toBeVisible();
  for (const sheet of await sheetsOf(page)) expect(sheet.css, sheet.href).not.toContain(prefix);
  await page.screenshot({ path: testInfo.outputPath("seen-home.png") });

  const stranger = await browser.newContext();
  try {
    const seen = await stranger.newPage();
    for (const path of ["/login", "/register"]) {
      await seen.goto(path);
      await expect(seen.locator("form")).toBeVisible();
      for (const sheet of await sheetsOf(seen)) expect(sheet.css, sheet.href).not.toContain(prefix);
    }
    await seen.goto("/login");
    await seen.screenshot({ path: testInfo.outputPath("seen-login.png") });
  } finally {
    await stranger.close();
  }
});
