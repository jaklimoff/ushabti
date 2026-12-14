import { expect, test, type Page } from "@playwright/test";
import { createProject, inDatabase, register, unique } from "./helpers";

/*
 * USH-658: a board's first page carries only the archived tasks its first
 * paint names, and the stream's first read brings the rest.
 */

const ARCHIVED = 2_000;

/** Puts `count` archived tasks straight into the project, numbered from 1. */
async function seedArchived(projectId: string, count: number) {
  await inDatabase(async (db) => {
    await db.query(
      `insert into tasks (project_id, number, title, position, created_by, archived_at)
       select $1, n, 'Archived task ' || lpad(n::text, 4, '0'), 'a' || lpad(n::text, 5, '0') || '1',
              (select owner_id from projects where id = $1), now() - n * interval '1 minute'
         from generate_series(1, $2::int) as n`,
      [projectId, count],
    );
    await db.query(`update projects set task_counter = $2 where id = $1`, [projectId, count]);
  });
}

async function boardOf(page: Page, projectId: string) {
  return (await page.request.get(`/api/projects/${projectId}/board`)).json();
}

/** The board's own stream never answers, so what is drawn is the first page alone. */
async function noStream(page: Page) {
  await page.route("**/api/projects/*/stream**", (route) => route.abort());
}

test.describe("A board with a long archive", () => {
  test.beforeEach(() => test.setTimeout(90_000));

  test("carries none of the titles nothing names in its first HTML", async ({ page }) => {
    await register(page);
    const projectId = await createProject(page, unique("Long archive"));
    await seedArchived(projectId, ARCHIVED);

    const html = await (await page.request.get(`/p/${projectId}`)).text();
    expect(html).not.toContain("Archived task");
    // The route agents read still carries every one.
    expect((await boardOf(page, projectId)).archived).toHaveLength(ARCHIVED);
  });

  test("a Tasks chip names an archived task by its key on the first paint", async ({
    page,
  }, testInfo) => {
    await register(page);
    const projectId = await createProject(page, unique("Named archive"));
    await seedArchived(projectId, ARCHIVED);
    const made = await page.request.post(`/api/projects/${projectId}/properties`, {
      data: { name: "Duplicates", type: "relation" },
    });
    expect(made.status()).toBe(201);
    const board = await boardOf(page, projectId);
    const duplicates = board.properties.find((p: { name: string }) => p.name === "Duplicates");
    const named = board.archived.find((t: { number: number }) => t.number === 1234);
    const main = board.views.find((v: { isDefault: boolean }) => v.isDefault);
    const ruled = await page.request.patch(`/api/views/${main.id}`, {
      data: {
        filters: { rules: [{ propertyId: duplicates.id, op: "is_not", values: [named.id] }] },
      },
    });
    expect(ruled.ok()).toBe(true);

    const html = await (await page.request.get(`/p/${projectId}`)).text();
    expect(html).toContain("Archived task 1234");
    expect(html).not.toContain("Archived task 1233");

    await noStream(page);
    await page.goto(`/p/${projectId}`);
    const chip = page.getByTestId("filter-chip");
    await expect(chip).toBeVisible();
    await expect(chip).toContainText(named.key);
    await expect(chip).not.toContainText("a deleted task");
    await page.screenshot({ path: testInfo.outputPath("seen-archived-chip.png") });
  });

  test("a link to an archived task opens its panel", async ({ page }) => {
    await register(page);
    const projectId = await createProject(page, unique("Archive link"));
    await seedArchived(projectId, ARCHIVED);
    const key = `${(await boardOf(page, projectId)).project.key}-777`;

    await noStream(page);
    await page.goto(`/p/${projectId}?task=${key}`);
    await expect(page.getByTestId("task-panel")).toBeVisible();
    await expect(page.getByTestId("task-title")).toHaveText("Archived task 0777");
  });

  test("search finds an archived task by its title a moment after the board opens", async ({
    page,
  }, testInfo) => {
    await register(page);
    const projectId = await createProject(page, unique("Archive search"));
    await seedArchived(projectId, ARCHIVED);

    await page.goto(`/p/${projectId}`);
    await page.getByTestId("search-button").click();
    const box = page.getByTestId("search-box");
    await expect(box).toBeFocused();
    await box.fill("Archived task 1500");
    const hits = page.getByTestId("search-hit");
    await expect(hits.first()).toContainText("Archived task 1500");
    await page.screenshot({ path: testInfo.outputPath("seen-archived-search.png") });
  });
});
