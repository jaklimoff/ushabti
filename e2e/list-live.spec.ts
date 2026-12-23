import { expect, test } from "@playwright/test";
import { createProject, register, unique } from "./helpers";

/*
 * A list's page follows its projects as Home does: a task made somewhere
 * else rings the tab's one stream, and the page reads itself again.
 */

test("a list's page shows a changed count without a reload", async ({ page }, testInfo) => {
  await register(page, "List Watcher");
  const projectId = await createProject(page, unique("Harbour"));
  const made = await page.request.post("/api/lists", {
    data: { name: "Everything", projectId },
  });
  expect(made.ok()).toBeTruthy();
  const listId = ((await made.json()).list as { id: string }).id;

  const streams: string[] = [];
  page.on("request", (req) => {
    const url = new URL(req.url());
    if (url.pathname.endsWith("/stream")) streams.push(url.pathname);
  });
  await page.goto(`/lists/${listId}`);
  const total = page.getByTestId("list-total");
  await expect(total).toHaveText("0");

  /* Somebody else's write: the request does not come from the page. */
  const task = await page.request.post(`/api/projects/${projectId}/tasks`, {
    data: { title: "Arrives live" },
  });
  expect(task.ok()).toBeTruthy();

  await expect(total).toHaveText("1");
  await expect(page.getByTestId("list-row")).toHaveText(/Arrives live/);
  expect(streams).toEqual(["/api/home/stream"]);
  await page.screenshot({ path: testInfo.outputPath("seen-list-live.png") });
});
