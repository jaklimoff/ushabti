import { expect, type Page } from "@playwright/test";
import {
  addFilter,
  card,
  column,
  createProject,
  putFilterOnView,
  register,
  settles,
  test,
  unique,
} from "./helpers";

/*
 * A board filtered by Parent, the built-in word. What each operator keeps and
 * what a seed writes are `parent-filter.test.ts`; this is the screen: the word
 * in the menu, the chip, the composer, a reload, Save for everyone and the
 * clash.
 */

type Made = { id: string; key: string; parentId?: string | null };

async function make(
  page: Page,
  projectId: string,
  title: string,
  parentId: string | null = null,
): Promise<Made> {
  const res = await page.request.post(`/api/projects/${projectId}/tasks`, {
    data: { title, values: {} },
  });
  expect(res.ok()).toBeTruthy();
  const task = (await res.json()).task as Made;
  if (parentId) {
    const put = await page.request.put(`/api/tasks/${task.id}/parent`, { data: { parentId } });
    expect(put.ok()).toBeTruthy();
  }
  return task;
}

/* A part names its parent on its card, so a parent is found by its own title. */
function titled(page: Page, title: string) {
  return page
    .getByTestId("card")
    .filter({ has: page.getByTestId("card-title").getByText(title, { exact: true }) });
}

function chip(page: Page) {
  return page.getByTestId("filter-chip");
}

async function pickOp(page: Page, op: string) {
  await chip(page).click();
  await settles(page, /\/api\/views\/[0-9a-f-]+\/lens$/, () =>
    page.getByRole("button", { name: op, exact: true }).click(),
  );
  await page.keyboard.press("Escape");
}

test("a board filters by the parent of each task", async ({ page }, testInfo) => {
  await register(page);
  const projectId = await createProject(page, unique("Epics"));

  const epic = await make(page, projectId, "Sign-in epic");
  await make(page, projectId, "Sign in with a passkey", epic.id);
  await make(page, projectId, "Sign in with GitHub", epic.id);
  await make(page, projectId, "A loose task");
  const other = await make(page, projectId, "Export epic");
  await make(page, projectId, "Export to CSV", other.id);

  await page.goto(`/p/${projectId}`);
  await expect(card(page, "A loose task")).toBeVisible();

  // The word is in the menu, beside the other built-in words.
  await page.getByTestId("filter-button").click();
  await expect(page.getByTestId("filter-menu")).toContainText("Parent");
  await page.keyboard.press("Escape");

  // "is": exactly the direct parts, named by the parent's key on the chip.
  await addFilter(page, "Parent", epic.key);
  await expect(chip(page)).toHaveText(`Parent is ${epic.key}`);
  await expect(card(page, "Sign in with a passkey")).toBeVisible();
  await expect(card(page, "Sign in with GitHub")).toBeVisible();
  await expect(titled(page, "Sign-in epic")).toHaveCount(0);
  await expect(card(page, "A loose task")).toHaveCount(0);
  await expect(card(page, "Export to CSV")).toHaveCount(0);

  // A task added under it becomes a part, and the composer says so first.
  await page.getByRole("button", { name: "Add a task to Backlog" }).first().click();
  await expect(column(page, "Backlog")).toContainText(`sets Parent ${epic.key}`);
  await page.screenshot({ path: testInfo.outputPath("seen-parent-filter-composer.png") });
  const input = page.getByPlaceholder("What needs doing?");
  await input.fill("Sign in with a magic link");
  await input.press("Enter");
  await expect(card(page, "Sign in with a magic link")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.reload();
  await expect(chip(page)).toHaveText(`Parent is ${epic.key}`);
  await expect(card(page, "Sign in with a magic link")).toBeVisible();

  // "is not" keeps the tasks with no parent.
  await pickOp(page, "is not");
  await expect(chip(page)).toHaveText(`Parent is not ${epic.key}`);
  await expect(titled(page, "Sign-in epic")).toBeVisible();
  await expect(card(page, "A loose task")).toBeVisible();
  await expect(card(page, "Export to CSV")).toBeVisible();
  await expect(card(page, "Sign in with GitHub")).toHaveCount(0);

  // "is empty" keeps the top-level tasks only, "is not empty" the parts only.
  await pickOp(page, "is empty");
  await expect(chip(page)).toHaveText("Parent is empty");
  await expect(titled(page, "Sign-in epic")).toBeVisible();
  await expect(card(page, "A loose task")).toBeVisible();
  await expect(card(page, "Export to CSV")).toHaveCount(0);
  await expect(card(page, "Sign in with GitHub")).toHaveCount(0);
  await pickOp(page, "is not empty");
  await expect(card(page, "Export to CSV")).toBeVisible();
  await expect(card(page, "Sign in with GitHub")).toBeVisible();
  await expect(titled(page, "Sign-in epic")).toHaveCount(0);
  await expect(card(page, "A loose task")).toHaveCount(0);

  // A parent deleted since reads as a deleted task, and the rule goes on working.
  await settles(page, /\/api\/views\/[0-9a-f-]+\/lens$/, () =>
    page.getByRole("button", { name: "Remove the filter Parent is not empty" }).click(),
  );
  await addFilter(page, "Parent", other.key);
  await expect(card(page, "Export to CSV")).toBeVisible();
  expect((await page.request.delete(`/api/tasks/${other.id}`)).ok()).toBeTruthy();
  await page.reload();
  await expect(chip(page)).toHaveText("Parent is a deleted task");
  await expect(card(page, "Export to CSV")).toBeVisible();
  await expect(card(page, "A loose task")).toHaveCount(0);

  // A task added under a deleted parent says nothing about a parent.
  await page.getByRole("button", { name: "Add a task to Backlog" }).first().click();
  await expect(page.getByPlaceholder("What needs doing?")).toBeVisible();
  await expect(column(page, "Backlog")).not.toContainText("sets Parent");
  await page.keyboard.press("Escape");

  // Save for everyone carries it, a reload keeps it, and a second Parent rule is refused.
  await putFilterOnView(page);
  await page.reload();
  await expect(chip(page)).toHaveText("Parent is a deleted task");
  await expect(card(page, "Export to CSV")).toBeVisible();
  await page.getByTestId("filter-button").click();
  const search = page.getByTestId("filter-search");
  await search.fill("Parent");
  await search.press("Enter");
  await expect(page.getByTestId("filter-refused")).toHaveText(
    "The view already filters Parent. Remove it for everyone first.",
  );
  await page.screenshot({ path: testInfo.outputPath("seen-parent-filter.png") });
});

test("a new task names only a parent the parent route would take", async ({ page }) => {
  await register(page);
  const projectId = await createProject(page, unique("Seeds"));
  const epic = await make(page, projectId, "Epic");
  const part = await make(page, projectId, "Part", epic.id);
  const old = await make(page, projectId, "Old epic");
  const gone = await make(page, projectId, "Gone epic");
  expect((await page.request.post(`/api/tasks/${old.id}/archive`)).ok()).toBeTruthy();
  expect((await page.request.delete(`/api/tasks/${gone.id}`)).ok()).toBeTruthy();

  const add = async (parentId: string) => {
    const res = await page.request.post(`/api/projects/${projectId}/tasks`, {
      data: { title: "New", values: {}, parentId },
    });
    expect(res.status()).toBe(201);
    return ((await res.json()).task as Made).parentId;
  };
  expect(await add(epic.id)).toBe(epic.id);
  // Archived, deleted, or a part itself: written, with no parent.
  expect(await add(old.id)).toBeNull();
  expect(await add(gone.id)).toBeNull();
  expect(await add(part.id)).toBeNull();
});
