import { expect, test, type Page } from "@playwright/test";
import { card, column, createProject, register, unique } from "./helpers";

type Property = { id: string; name: string; options: { id: string; name: string }[] };

/*
 * A part names its parent in one quiet line under its title, and pressing
 * that line opens the parent, never the part it sits on.
 */
async function aParentAndTwoParts(page: Page) {
  await register(page);
  const projectId = await createProject(page, unique("Parent"));
  const read = await page.request.get(`/api/projects/${projectId}/board`);
  const { properties } = (await read.json()) as { properties: Property[] };
  const status = properties.find((p) => p.name === "Status")!;
  const todo = status.options.find((o) => o.name === "Todo")!.id;
  const make = async (title: string) => {
    const made = await page.request.post(`/api/projects/${projectId}/tasks`, {
      data: { title, values: { [status.id]: todo } },
    });
    expect(made.status()).toBe(201);
    return ((await made.json()) as { task: { id: string; key: string } }).task;
  };
  const epic = await make("Import a project from GitHub");
  for (const title of ["Read the sub-issues", "Bring the Status columns"]) {
    const part = await make(title);
    const put = await page.request.put(`/api/tasks/${part.id}/parent`, {
      data: { parentId: epic.id },
    });
    expect(put.ok()).toBe(true);
  }
  return epic;
}

test("a part's card names its parent, and pressing the name opens it", async ({
  page,
}, testInfo) => {
  const epic = await aParentAndTwoParts(page);
  await page.reload();

  for (const title of ["Read the sub-issues", "Bring the Status columns"]) {
    const line = card(page, title).first().getByTestId("card-parent");
    await expect(line).toBeVisible();
    await expect(line).toContainText(epic.key);
    await expect(line).toContainText("Import a project from GitHub");
  }
  /* The parent keeps its count of parts and names no parent of its own. */
  const parent = page.locator(`[data-testid="card"][data-task-id="${epic.id}"]`);
  await expect(parent).toContainText("0/2");
  await expect(parent.getByTestId("card-parent")).toHaveCount(0);

  await column(page, "Todo").screenshot({
    path: testInfo.outputPath("seen-parent-line.png"),
  });

  await card(page, "Read the sub-issues")
    .first()
    .getByRole("button", { name: `Open the parent, ${epic.key} Import a project from GitHub` })
    .click();
  const panel = page.getByTestId("task-panel");
  await expect(panel).toBeVisible();
  await expect(panel.getByTestId("task-title")).toHaveValue("Import a project from GitHub");
  await expect(page).toHaveURL(new RegExp(epic.key));
});
