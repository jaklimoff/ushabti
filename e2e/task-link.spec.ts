import { expect } from "@playwright/test";
import {
  addTask,
  animationsEnd,
  card,
  createProject,
  holdsStill,
  register,
  test,
  unique,
} from "./helpers";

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

/* USH-765: the server draws the panel and the board of a link, and the card
   comes out from under the panel once the page is alive. */
test("a task opened from its address has its card beside the panel", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await register(page, "Jack");
  const projectId = await createProject(page, unique("Beside"));
  await addTask(page, "Done", "Under the panel");
  const board = await (await page.request.get(`/api/projects/${projectId}/board`)).json();
  const task = board.tasks.find((t: { title: string }) => t.title === "Under the panel");

  await page.goto(`/p/${projectId}?task=${task.key}`);
  const panel = page.getByTestId("task-panel");
  await expect(panel).toBeVisible();
  await animationsEnd(panel);
  await expect
    .poll(async () => {
      const at = (await card(page, "Under the panel").boundingBox())!;
      return (await panel.boundingBox())!.x - (at.x + at.width);
    })
    .toBeGreaterThanOrEqual(11);
  await expect(panel.locator(":focus")).toHaveCount(1);
  await page.screenshot({ path: testInfo.outputPath("seen-card-beside-panel.png") });
});

/* The server knows neither the folds nor the last view of a browser, so the
   first board the page draws is not the one it ends on. The card is brought
   into view on the board of the end, and only there. */
test("a link measures the board this browser folded", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await register(page, "Jack");
  const projectId = await createProject(page, unique("Folded"));
  await addTask(page, "Ready", "Clear once folded");
  const board = await (await page.request.get(`/api/projects/${projectId}/board`)).json();
  const task = board.tasks.find((t: { title: string }) => t.title === "Clear once folded");
  await page.getByRole("button", { name: "Close task" }).click();
  for (const name of ["Backlog", "Todo"])
    await page.getByRole("button", { name: `Fold the column ${name}` }).click();

  await page.goto(`/p/${projectId}?task=${task.key}`);
  const panel = page.getByTestId("task-panel");
  await expect(panel.locator(":focus")).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Fold the column Todo" })).toHaveCount(0);
  await animationsEnd(panel);
  const left = () => page.getByTestId("board-canvas").evaluate((el) => el.scrollLeft);
  expect(await holdsStill(page, left)).toBe(0);
  const at = (await card(page, "Clear once folded").boundingBox())!;
  expect(at.x + at.width).toBeLessThan((await panel.boundingBox())!.x - 11);
  await page.screenshot({ path: testInfo.outputPath("seen-link-folded.png") });
});

test("a link with no view measures the board this browser had open", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await register(page, "Jack");
  const projectId = await createProject(page, unique("Last view"));
  await addTask(page, "Backlog", "Far on the other board");
  await page.getByRole("button", { name: "Close task" }).click();
  const read = async () =>
    (await page.request.get(`/api/projects/${projectId}/board`)).json() as Promise<{
      tasks: { id: string; key: string }[];
      properties: { id: string; name: string; options: { id: string }[] }[];
    }>;
  const board = await read();
  const [task] = board.tasks;
  const priority = board.properties.find((p) => p.name === "Priority")!;
  /* The last column, which lies furthest under the panel. */
  const set = await page.request.put(`/api/tasks/${task.id}/values/${priority.id}`, {
    data: { value: priority.options.at(-1)!.id },
  });
  expect(set.ok()).toBe(true);
  const made = await page.request.post(`/api/projects/${projectId}/views`, {
    data: { name: "By priority", kind: "board", groupById: priority.id },
  });
  expect(made.ok()).toBe(true);
  await page.reload();
  await page.getByTestId("view-pill").filter({ hasText: "By priority" }).click();
  await expect(page.getByTestId("column").first()).toContainText("Urgent");

  await page.goto(`/p/${projectId}?task=${task.key}`);
  const panel = page.getByTestId("task-panel");
  await expect(panel.locator(":focus")).toHaveCount(1);
  await expect(page.getByTestId("column").first()).toContainText("Urgent");
  await animationsEnd(panel);
  const gap = async () => {
    const at = (await card(page, "Far on the other board").boundingBox())!;
    return (await panel.boundingBox())!.x - (at.x + at.width);
  };
  expect(await holdsStill(page, gap)).toBeGreaterThanOrEqual(11);
  await page.screenshot({ path: testInfo.outputPath("seen-link-last-view.png") });
});
