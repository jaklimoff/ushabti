import { expect, test } from "@playwright/test";
import { createProject, inDatabase, register, unique } from "./helpers";

/*
 * A file the board removed keeps its row with a mark, and the markdown that
 * names it is not touched. Nothing sets the mark yet, so the row is marked
 * here by hand. The words themselves are `removed-file.test.ts`; this walks
 * the box, the page of a comment and the strip, and the 410 behind them.
 */
test("a removed file reads as one quiet line in the box, a comment and the strip", async ({
  page,
}, testInfo) => {
  await register(page, "Owner Person");
  const projectId = await createProject(page, unique("Removed"));
  const id = crypto.randomUUID();
  const line = `![bug-repro.mov](/api/attachments/${id})`;
  const made = await page.request.post(`/api/projects/${projectId}/tasks`, {
    data: { title: "Had a recording", description: `Seen here:\n\n${line}\n` },
  });
  expect(made.ok()).toBeTruthy();
  const { task } = (await made.json()) as { task: { id: string; key: string } };
  expect(
    (await page.request.post(`/api/tasks/${task.id}/comments`, { data: { body: line } })).ok(),
  ).toBeTruthy();
  expect((await page.request.post(`/api/tasks/${task.id}/archive`)).ok()).toBeTruthy();

  await inDatabase(async (db) => {
    await db.query(`update projects set time_zone = 'UTC' where id = $1`, [projectId]);
    await db.query(`update tasks set archived_at = '2026-11-01T10:00:00Z' where id = $1`, [
      task.id,
    ]);
    await db.query(
      `insert into attachments
         (id, project_id, task_id, key, name, mime, size, ready_at, removed_at)
       values ($1, $2, $3, $4, 'bug-repro.mov', 'video/quicktime', 1024,
         '2026-10-30T09:00:00Z', '2026-12-01T11:00:00Z')`,
      [id, projectId, task.id, `projects/${projectId}/${id}`],
    );
  });

  const gone = await page.request.get(`/api/attachments/${id}`, { maxRedirects: 0 });
  expect(gone.status()).toBe(410);
  expect(((await gone.json()) as { error: string }).error).toBe(
    "bug-repro.mov was removed from this board.",
  );

  const listed = await page.request.get(`/api/tasks/${task.id}/attachments`);
  const { attachments } = (await listed.json()) as {
    attachments: Array<{ id: string; removedAt: string | null }>;
  };
  expect(attachments).toEqual([
    expect.objectContaining({ id, removedAt: "2026-12-01T11:00:00.000Z" }),
  ]);

  await page.goto(`/p/${projectId}?task=${task.key}`);
  // A panel on its way out can still stand beside the one coming in.
  const panel = page.getByTestId("task-panel").filter({ visible: true });
  await expect(panel).toBeVisible();
  const said = /^▶ bug-repro\.mov — removed 30 days after archive \(1 Dec( 2026)?\)$/;

  // The box: the description, drawn live.
  await expect(panel.locator(".cm-lp-removed")).toHaveText(said);
  // The page: a comment, drawn as markdown.
  await expect(panel.getByTestId("comment").locator("[data-file-removed]")).toHaveText(said);
  // The strip under the description.
  await expect(panel.getByTestId("files").getByTestId("file")).toHaveText(said);
  // Never a player.
  await expect(panel.locator("video")).toHaveCount(0);

  await panel.getByTestId("files").scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("seen-removed-file.png") });
});
