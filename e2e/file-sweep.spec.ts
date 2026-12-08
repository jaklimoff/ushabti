import { expect, test } from "@playwright/test";
import { createProject, inDatabase, register, unique } from "./helpers";
import { openTab } from "./tabs";

/*
 * The hourly sweep removes a video once its task has been archived longer
 * than the project keeps videos. The test server sweeps every two seconds
 * (`USHABTI_FILE_SWEEP_MS` in playwright.config.ts), so the spec sets the
 * rule, moves the archive two days back and waits for the sweep it did not
 * start. The rules themselves are `file-sweep.test.ts`.
 */
test("a video whose day is up is removed by the sweep and reads as a quiet line", async ({
  page,
}, testInfo) => {
  await register(page, "Sweep Owner");
  const projectId = await createProject(page, unique("Sweep"));
  const rule = await page.request.patch(`/api/projects/${projectId}`, {
    data: { fileRetention: { video: 1 } },
  });
  expect(rule.ok()).toBeTruthy();

  const id = crypto.randomUUID();
  const line = `![bug-repro.mov](/api/attachments/${id})`;
  const description = `Seen here:\n\n${line}\n`;
  const made = await page.request.post(`/api/projects/${projectId}/tasks`, {
    data: { title: "Had a recording", description },
  });
  expect(made.ok()).toBeTruthy();
  const { task } = (await made.json()) as { task: { id: string; key: string } };
  expect((await page.request.post(`/api/tasks/${task.id}/archive`)).ok()).toBeTruthy();

  await inDatabase(async (db) => {
    await db.query(`update projects set time_zone = 'UTC' where id = $1`, [projectId]);
    await db.query(
      `insert into attachments (id, project_id, task_id, key, name, mime, size, ready_at)
       values ($1, $2, $3, $4, 'bug-repro.mov', 'video/quicktime', 1024, now() - interval '3 days')`,
      [id, projectId, task.id, `projects/${projectId}/${id}`],
    );
    // Archived two days and an hour ago: past the one day videos are kept.
    await db.query(
      `update tasks set archived_at = now() - interval '2 days 1 hour' where id = $1`,
      [task.id],
    );
  });

  await expect
    .poll(
      () =>
        inDatabase(async (db) => {
          const { rows } = await db.query<{ removed_at: Date | null }>(
            `select removed_at from attachments where id = $1`,
            [id],
          );
          return rows[0]?.removed_at !== null;
        }),
      { timeout: 30_000 },
    )
    .toBe(true);

  const gone = await page.request.get(`/api/attachments/${id}`, { maxRedirects: 0 });
  expect(gone.status()).toBe(410);

  const { feed, text } = await inDatabase(async (db) => {
    const lines = await db.query<{ actor_id: string | null; data: Record<string, unknown> }>(
      `select actor_id, data from activity where task_id = $1 and kind = 'attachment'`,
      [task.id],
    );
    const concerns = await db.query(
      `select 1 from activity_concerns c join activity a on a.id = c.activity_id
        where a.task_id = $1 and a.kind = 'attachment'`,
      [task.id],
    );
    const row = await db.query<{ description: string }>(
      `select description from tasks where id = $1`,
      [task.id],
    );
    return { feed: { lines: lines.rows, rung: concerns.rowCount }, text: row.rows[0].description };
  });
  expect(feed.lines).toEqual([
    {
      actor_id: null,
      data: expect.objectContaining({ action: "removed", attachmentId: id, swept: true, days: 2 }),
    },
  ]);
  expect(feed.rung).toBe(0);
  expect(text).toBe(description);

  await page.goto(`/p/${projectId}?task=${task.key}`);
  const panel = page.getByTestId("task-panel").filter({ visible: true });
  await expect(panel).toBeVisible();
  const said = /^▶ bug-repro\.mov — removed 2 days after archive \(.+\)$/;
  await expect(panel.locator(".cm-lp-removed")).toHaveText(said);
  await expect(panel.getByTestId("files").getByTestId("file")).toHaveText(said);
  await expect(panel.locator("video")).toHaveCount(0);

  await openTab(page, /^Activity/);
  await expect(
    page
      .getByTestId("activity-line")
      .filter({ hasText: "The file “bug-repro.mov” was removed 2 days after the archive" }),
  ).toHaveCount(1);
  await page.screenshot({ path: testInfo.outputPath("seen-file-sweep.png") });
});
