import { expect, test } from "@playwright/test";
import { addTask, createProject, register, unique } from "./helpers";

/* USH-612: the server draws the task panel for a `?task=` address, and the
   panel's stylesheet has to come with that page. It came only with the
   panel's chunk, so a shared link painted the panel as plain text down the
   right edge until the scripts arrived. With the bundles held back, all the
   page has is what the server sent; its own inline scripts still run, as
   they do before the bundles of a slow first load. */
test("a task opened from its address is styled before any script runs", async ({
  page,
  browser,
}, testInfo) => {
  await register(page, "Jack");
  const projectId = await createProject(page, unique("Link"));
  await addTask(page, "Todo", "Read the shared link");
  const board = await (await page.request.get(`/api/projects/${projectId}/board`)).json();
  const task = board.tasks.find((t: { title: string }) => t.title === "Read the shared link");

  const bare = await browser.newContext({
    storageState: await page.context().storageState(),
  });
  try {
    const seen = await bare.newPage();
    await seen.route(/\/_next\/static\/.*\.js(\?|$)/, (route) => route.abort());
    await seen.goto(`/p/${projectId}?task=${task.key}`);
    const panel = seen.getByTestId("task-panel");
    await expect(panel).toBeVisible();
    await expect(panel).toHaveCSS("position", "absolute");
    await expect(panel).toHaveCSS("display", "flex");
    await seen.screenshot({ path: testInfo.outputPath("seen-task-link-unhydrated.png") });
  } finally {
    await bare.close();
  }
});
