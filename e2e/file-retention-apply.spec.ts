import { expect, test, type Page } from "@playwright/test";
import {
  createProject,
  reloadSettings,
  gotoSettings,
  hydrated,
  inDatabase,
  register,
  unique,
} from "./helpers";

/*
 * A retention change that would remove files asks first, with the numbers
 * the server counts, and an archived task says when its files go. The counts
 * and the sweep are `file-retention-apply.test.ts`; this walks the screens.
 */

async function archivedTask(page: Page, projectId: string, title: string, daysAgo: number) {
  const made = await page.request.post(`/api/projects/${projectId}/tasks`, { data: { title } });
  expect(made.ok()).toBeTruthy();
  const { task } = (await made.json()) as { task: { id: string; key: string } };
  expect((await page.request.post(`/api/tasks/${task.id}/archive`)).ok()).toBeTruthy();
  await inDatabase((db) =>
    db.query(`update tasks set archived_at = now() - make_interval(days => $2) where id = $1`, [
      task.id,
      daysAgo,
    ]),
  );
  return task;
}

async function video(projectId: string, taskId: string, size: number) {
  const id = crypto.randomUUID();
  await inDatabase((db) =>
    db.query(
      `insert into attachments (id, project_id, task_id, key, name, mime, size, ready_at)
       values ($1, $2, $3, $4, $5, 'video/mp4', $6, now() - interval '30 days')`,
      [id, projectId, taskId, `projects/${projectId}/${id}`, `${id.slice(0, 6)}.mp4`, size],
    ),
  );
  return id;
}

const removedCount = (ids: string[]) =>
  inDatabase(async (db) => {
    const { rows } = await db.query<{ n: string }>(
      `select count(*) as n from attachments where id = any($1) and removed_at is not null`,
      [ids],
    );
    return Number(rows[0].n);
  });

test("a shorter rule asks with the real numbers; Put it back keeps, Yes, apply removes", async ({
  page,
}, testInfo) => {
  await register(page, "Apply Owner");
  const projectId = await createProject(page, unique("Apply"));
  const old = await archivedTask(page, projectId, "Old recording", 20);
  const recent = await archivedTask(page, projectId, "Recent recording", 3);
  const MiB = 1024 * 1024;
  const due = [await video(projectId, old.id, 3 * MiB), await video(projectId, old.id, 2 * MiB)];
  const kept = await video(projectId, recent.id, 9 * MiB);

  await gotoSettings(page, projectId, "project");
  const files = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "Files" }) });
  const videoDays = files.getByLabel("Days videos are kept after the task is archived");
  await expect(videoDays).toHaveValue("30");
  await hydrated(videoDays);

  const question = files.getByText("This removes 2 files (5 MiB) from 1 archived task now.");
  await videoDays.fill("7");
  await videoDays.blur();
  await expect(question).toBeVisible();
  await files.screenshot({ path: testInfo.outputPath("seen-retention-question.png") });

  await files.getByRole("button", { name: "Put it back" }).click();
  await expect(videoDays).toHaveValue("30");
  await reloadSettings(page);
  await expect(videoDays).toHaveValue("30");
  expect(await removedCount([...due, kept])).toBe(0);

  await hydrated(videoDays);
  await videoDays.fill("7");
  await videoDays.blur();
  await expect(question).toBeVisible();
  const [answer] = await Promise.all([
    page.waitForResponse(
      (r) => r.url().endsWith(`/api/projects/${projectId}`) && r.request().method() === "PATCH",
    ),
    files.getByRole("button", { name: "Yes, apply" }).click(),
  ]);
  /* Gone by the time the answer is back. The test server also sweeps every
     two seconds, so which pass took them is `file-retention-apply.test.ts`. */
  expect(answer.ok()).toBeTruthy();
  expect(await removedCount(due)).toBe(2);
  expect(await removedCount([kept])).toBe(0);
  await expect(videoDays).toHaveValue("7");

  // Longer days remove nothing more, so they save on blur with no question.
  await Promise.all([
    page.waitForResponse(
      (r) => r.url().endsWith(`/api/projects/${projectId}`) && r.request().method() === "PATCH",
    ),
    (async () => {
      await videoDays.fill("60");
      await videoDays.blur();
    })(),
  ]);
  await expect(files.getByText(/This removes/)).toHaveCount(0);
});

test("an archived task says once when its videos go", async ({ page }, testInfo) => {
  await register(page, "Notice Owner");
  const projectId = await createProject(page, unique("Notice"));
  const task = await archivedTask(page, projectId, "Has recordings", 5);
  await video(projectId, task.id, 1024);
  await video(projectId, task.id, 2048);

  await page.goto(`/p/${projectId}?task=${task.key}`);
  const panel = page.getByTestId("task-panel").filter({ visible: true });
  const strip = panel.getByTestId("files");
  await expect(strip.getByTestId("file")).toHaveCount(2);
  // Thirty days from an archive five days ago: 25 days from now.
  await expect(strip.getByTestId("files-going")).toHaveCount(1);
  await expect(strip.getByTestId("files-going")).toHaveText(
    /^Videos on this task are removed on \d{1,2} [A-Z][a-z]{2}( \d{4})?\.$/,
  );
  await strip.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("seen-files-going.png") });
});
