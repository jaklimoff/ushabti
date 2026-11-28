import { expect, test, type Page } from "@playwright/test";
import {
  addListView,
  column,
  createProject,
  dragOnto,
  listOrder,
  listRow,
  register,
  unique,
} from "./helpers";

type Property = { id: string; name: string; options: { id: string; name: string }[] };

/*
 * A list can draw each parent's parts folded under it, as the Epics view the
 * owner asked for on 2026-11-28. Two parents and a loose task, made through
 * the API so the spec is about the list and not about linking.
 */
async function twoParentsAndALooseTask(page: Page) {
  await register(page);
  const projectId = await createProject(page, unique("Tree"));
  const read = await page.request.get(`/api/projects/${projectId}/board`);
  const { properties } = (await read.json()) as { properties: Property[] };
  const status = properties.find((p) => p.name === "Status")!;
  const option = (name: string) => status.options.find((o) => o.name === name)!.id;
  const make = async (title: string, state = "Todo", parentId: string | null = null) => {
    const made = await page.request.post(`/api/projects/${projectId}/tasks`, {
      data: { title, values: { [status.id]: option(state) } },
    });
    expect(made.status()).toBe(201);
    const task = ((await made.json()) as { task: { id: string; key: string } }).task;
    if (parentId) {
      const put = await page.request.put(`/api/tasks/${task.id}/parent`, { data: { parentId } });
      expect(put.ok()).toBe(true);
    }
    return task;
  };
  const epic = await make("Import a project from GitHub");
  await make("Read sub-issues into parents", "Todo", epic.id);
  await make("Bring Priority across as a select", "Todo", epic.id);
  await make("Columns from the Status options", "Done", epic.id);
  const phone = await make("The board on a phone");
  await make("Swipe between columns", "Todo", phone.id);
  await make("Dark scrollbars on Windows");
  return { epic, phone };
}

test("a list shows each parent's parts under it, folded until opened", async ({
  page,
}, testInfo) => {
  const { epic, phone } = await twoParentsAndALooseTask(page);
  await page.reload();
  await addListView(page, "Epics");
  await expect(page.getByTestId("task-count")).toHaveText("7 tasks");

  await page.getByTestId("card-button").click();
  await page.getByRole("switch", { name: "Parts under their parent" }).click();
  await page.getByRole("button", { name: "Close the columns" }).click();
  await expect(page.getByTestId("columns-panel")).toHaveCount(0);

  // Everything starts folded; the count still counts every task that passes.
  await expect
    .poll(() => listOrder(page))
    .toEqual([
      "Import a project from GitHub",
      "The board on a phone",
      "Dark scrollbars on Windows",
    ]);
  await expect(page.getByTestId("task-count")).toHaveText("7 tasks");

  const open = page.getByRole("button", { name: `Show the parts of ${epic.key}`, exact: true });
  await open.click();
  await expect
    .poll(() => listOrder(page))
    .toEqual([
      "Import a project from GitHub",
      "Read sub-issues into parents",
      "Bring Priority across as a select",
      "Columns from the Status options",
      "The board on a phone",
      "Dark scrollbars on Windows",
    ]);
  await expect(listRow(page, "Read sub-issues into parents")).toHaveAttribute("aria-level", "2");
  await expect(
    page.getByRole("button", { name: `Show the parts of ${phone.key}`, exact: true }),
  ).toHaveAttribute("aria-expanded", "false");

  await page.screenshot({ path: testInfo.outputPath("seen-list-tree.png") });

  // What is open is this person's, and it is still open after a reload.
  await page.reload();
  await expect(
    page.getByRole("button", { name: `Fold the parts of ${epic.key}`, exact: true }),
  ).toBeVisible();
  await expect(listRow(page, "Columns from the Status options")).toBeVisible();
});

test("two parts of one parent swap places, and the board reads the same order", async ({
  page,
}, testInfo) => {
  const { epic } = await twoParentsAndALooseTask(page);
  await page.reload();
  await addListView(page, "Epics");
  await page.getByTestId("card-button").click();
  await page.getByRole("switch", { name: "Parts under their parent" }).click();
  await page.getByRole("button", { name: "Close the columns" }).click();
  await page.getByRole("button", { name: `Show the parts of ${epic.key}`, exact: true }).click();
  await expect(listRow(page, "Read sub-issues into parents")).toBeVisible();

  await dragOnto(
    page,
    listRow(page, "Bring Priority across as a select"),
    listRow(page, "Read sub-issues into parents"),
    /\/api\/tasks\/[0-9a-f-]+\/move$/,
  );
  const after = [
    "Import a project from GitHub",
    "Bring Priority across as a select",
    "Read sub-issues into parents",
    "Columns from the Status options",
    "The board on a phone",
    "Dark scrollbars on Windows",
  ];
  await expect.poll(() => listOrder(page)).toEqual(after);

  await page.reload();
  await expect(page.getByTestId("list-view")).toBeVisible();
  await expect.poll(() => listOrder(page)).toEqual(after);
  await expect(listRow(page, "Bring Priority across as a select")).toHaveAttribute(
    "aria-level",
    "2",
  );
  await page.screenshot({ path: testInfo.outputPath("seen-list-tree-moved.png") });

  // One order, shared by every view. The board is the proof.
  await page.getByTestId("view-pill").filter({ hasText: "Board" }).click();
  await expect(column(page, "Todo").getByTestId("card-title")).toHaveText([
    "Import a project from GitHub",
    "Bring Priority across as a select",
    "Read sub-issues into parents",
    "The board on a phone",
    "Swipe between columns",
    "Dark scrollbars on Windows",
  ]);
});
