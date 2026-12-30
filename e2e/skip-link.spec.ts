import { expect, type Page } from "@playwright/test";
import {
  addTask,
  card,
  createProject,
  gotoSettings,
  register,
  reloadSettings,
  test,
  unique,
} from "./helpers";

/*
 * The first Tab of a signed-in page is a way past the sidebar and the bars.
 * It hangs in the layout the server draws, so only the whole app has it.
 */

/** Tab, once, from a page nobody has touched, then Enter on the link. */
async function skip(page: Page, shot?: string) {
  const link = page.getByRole("link", { name: "Skip to content" });
  await expect(link).toHaveCSS("opacity", "0");
  await page.keyboard.press("Tab");
  await expect(link).toBeFocused();
  await expect(link).toHaveCSS("opacity", "1");
  if (shot) await page.screenshot({ path: shot });
  const address = page.url();
  await page.keyboard.press("Enter");
  await expect(link).toHaveCSS("opacity", "0");
  expect(page.url()).toBe(address);
}

test("Tab and Enter skip to the content on the board, on Home and in Settings", async ({
  page,
}, testInfo) => {
  await register(page, "Keyboard Person");
  /* The sidebar comes with a second project. */
  await createProject(page, unique("Before"));
  const projectId = await createProject(page, unique("Skip"));
  const main = page.getByRole("main");

  /* A board with no task has no cursor, so its canvas takes the focus. */
  await page.goto(`/p/${projectId}`);
  await expect(page.getByTestId("column").first()).toBeVisible();
  await skip(page);
  await expect(main.locator(":focus")).toHaveCount(1);

  await addTask(page, "Todo", "The cursor card");
  await page.goto(`/p/${projectId}`);
  await expect(card(page, "The cursor card")).toBeVisible();
  await skip(page, testInfo.outputPath("seen-skip-link.png"));
  await expect(card(page, "The cursor card")).toBeFocused();
  await expect(page.getByTestId("task-panel")).toHaveCount(0);

  await page.goto("/projects");
  await expect(page.getByRole("link", { name: "+ New project" })).toBeVisible();
  await skip(page);
  await expect(main).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(main.locator(":focus")).toHaveCount(1);

  await gotoSettings(page, projectId, "people");
  await reloadSettings(page);
  await skip(page);
  await expect(main).toBeFocused();
});
