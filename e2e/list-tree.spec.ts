import { expect, type Page } from "@playwright/test";
import {
  addFilter,
  addListView,
  column,
  createProject,
  dragOnto,
  inDatabase,
  listOrder,
  listRow,
  register,
  test,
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
  return { epic, phone, projectId };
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
  // The drawer hands the focus back to the button that opened it.
  await expect(page.getByTestId("card-button")).toBeFocused();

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
  await expect(listRow(page, "Read sub-issues into parents")).toHaveAccessibleName(
    /a part of the task above$/,
  );
  /* A part's key is text people read, so it is drawn in the meta grey. */
  const keyColour = await listRow(page, "Read sub-issues into parents")
    .getByText(/^[A-Z0-9]+-\d+$/)
    .evaluate((el) => {
      const probe = document.createElement("span");
      probe.style.color = "var(--text-meta)";
      document.body.append(probe);
      const meta = getComputedStyle(probe).color;
      probe.remove();
      return { key: getComputedStyle(el).color, meta };
    });
  expect(keyColour.key).toBe(keyColour.meta);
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
  await expect(listRow(page, "Bring Priority across as a select")).toHaveAccessibleName(
    /a part of the task above$/,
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

test("a tree draws no Children or Parent column, and a loose part names its parent by the title", async ({
  page,
}, testInfo) => {
  const { epic, projectId } = await twoParentsAndALooseTask(page);
  await page.reload();
  await addListView(page, "Epics");
  const head = page.getByTestId("list-head");
  await expect(head.getByText("Children", { exact: true })).toHaveCount(1);
  await expect(head.getByText("Parent", { exact: true })).toHaveCount(1);

  /* What the card view and the lens hold before the tree, to show it wrote neither. */
  const saved = () =>
    inDatabase(async (client) => {
      const { rows } = await client.query<{ card: unknown; lens: unknown; project: unknown }>(
        `select v.card_view as card, p.card_view as project,
                (select l.filters from view_lenses l where l.view_id = v.id) as lens
           from views v join projects p on p.id = v.project_id
          where v.project_id = $1 and v.name = 'Epics'`,
        [projectId],
      );
      return rows[0];
    });
  const before = await saved();

  await page.getByTestId("card-button").click();
  await page.getByRole("switch", { name: "Parts under their parent" }).click();
  await expect(page.getByTestId("columns-nested-note")).toHaveText(
    "In a tree, the parts and the parent sit by the title.",
  );
  for (const id of ["_parts", "_parent"]) {
    const tick = page.locator(`[data-testid="columns-row"][data-column="${id}"] input`);
    await expect(tick).toBeDisabled();
    await expect(tick).toBeChecked();
  }
  await page.getByRole("button", { name: "Close the columns" }).click();

  await expect(head.getByText("Children", { exact: true })).toHaveCount(0);
  await expect(head.getByText("Parent", { exact: true })).toHaveCount(0);

  /* The parent shows its parts bar once, by the title. */
  const parent = listRow(page, "Import a project from GitHub");
  await expect(parent).toContainText("1/3");
  await expect(parent.getByText("1/3")).toHaveCount(1);

  /* A part under its parent names nothing. */
  await page.getByRole("button", { name: `Show the parts of ${epic.key}`, exact: true }).click();
  await expect(
    listRow(page, "Read sub-issues into parents").getByTestId("card-parent"),
  ).toHaveCount(0);

  /* A part whose parent did not pass is a top row, and names its parent by its title. */
  await addFilter(page, "Status", "Done");
  await expect.poll(() => listOrder(page)).toEqual(["Columns from the Status options"]);
  const loose = listRow(page, "Columns from the Status options");
  const name = loose.getByTestId("list-row-title").locator("..").getByTestId("card-parent");
  await expect(name).toContainText(epic.key);
  await expect(name).toContainText("Import a project from GitHub");
  await page.screenshot({ path: testInfo.outputPath("seen-list-tree-loose.png") });
  const filtered = (await saved()).lens;
  expect(filtered).not.toBeNull();

  await name.click();
  const panel = page.getByTestId("task-panel");
  await expect(panel.getByTestId("task-title")).toHaveText("Import a project from GitHub");
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);

  /* Off again, both headings are back as they were. */
  await page.getByTestId("card-button").click();
  await page.getByRole("switch", { name: "Parts under their parent" }).click();
  await expect(page.getByTestId("columns-nested-note")).toHaveCount(0);
  await page.getByRole("button", { name: "Close the columns" }).click();
  await expect(head.getByText("Children", { exact: true })).toHaveCount(1);
  await expect(head.getByText("Parent", { exact: true })).toHaveCount(1);

  const after = await saved();
  expect(after.card).toEqual(before.card);
  expect(after.project).toEqual(before.project);
  /* The filter wrote the lens; turning the tree off wrote nothing more there. */
  expect(after.lens).toEqual(filtered);
});

test("a part that the filter hides is picked under its open parent, and a fold lets it go", async ({
  page,
}, testInfo) => {
  const { epic } = await twoParentsAndALooseTask(page);
  await page.reload();
  await addListView(page, "Epics");
  await page.getByTestId("card-button").click();
  await page.getByRole("switch", { name: "Parts under their parent" }).click();
  await page.getByRole("button", { name: "Close the columns" }).click();
  await addFilter(page, "Status", "Todo");
  await page.getByRole("button", { name: `Show the parts of ${epic.key}`, exact: true }).click();

  // Done, so only its open parent draws it, and x picks it all the same.
  const hidden = listRow(page, "Columns from the Status options");
  await expect(hidden).toBeVisible();
  await hidden.focus();
  await page.keyboard.press("x");
  await expect(page.getByTestId("pick-count")).toHaveText("1 selected");
  await page.screenshot({ path: testInfo.outputPath("seen-list-tree-picked.png") });

  await page.getByRole("button", { name: `Fold the parts of ${epic.key}`, exact: true }).click();
  await expect(page.getByTestId("pick-bar")).toHaveCount(0);
});
