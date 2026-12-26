import { byTestId, gone, says } from "@/test/locate";
import { optionOf as anOption } from "@/test/dto";
import { afterEach, describe, expect, test } from "vitest";
import { commands, page, userEvent, type Locator } from "vitest/browser";
import { defaultCardView } from "@/lib/card-view";
import type { BoardData, PropertyDTO, ViewDTO } from "@/lib/types";
import { newProject, optionOf, propertyOf, renderWithBoard, ME, withTask } from "@/test/board";
import { controlsInsideButtons } from "@/test/a11y";
import { serving } from "@/test/panel";
import { BoardShell } from "./BoardApp";

/*
 * A value changed in its own cell of a list: a select, a sprint, a person or
 * a date opens the panel's own control under the cell, and a pick writes the
 * one task. Every other cell, and the title, still opens the task.
 */

const LIST_ID = "00000000-0000-4000-8000-777777777777";
const VALUE = /^\/api\/tasks\/[0-9a-f-]+\/values\/[0-9a-f-]+$/;

afterEach(async () => {
  await page.viewport(1440, 900);
});

/** A sprint property, whose options carry their days. */
function withSprint(data: BoardData): PropertyDTO {
  const sprint: PropertyDTO = {
    id: "00000000-0000-4000-8000-0000000005a1",
    name: "Sprint",
    type: "iteration",
    position: "z0000001",
    config: {},
    options: [
      anOption({
        id: "00000000-0000-4000-8000-0000000005b1",
        name: "Sprint 1",
        color: "#4b8fbe",
        position: "a0",
        startAt: "2026-12-01",
        targetAt: "2026-12-14",
      }),
      anOption({
        id: "00000000-0000-4000-8000-0000000005b2",
        name: "Sprint 2",
        color: "#3fb0c8",
        position: "a1",
        startAt: "2026-12-15",
        targetAt: "2026-12-28",
      }),
    ],
  };
  data.properties.push(sprint);
  return sprint;
}

/** A project whose list shows every property, the list its view. */
function project(view: Partial<ViewDTO> = {}): BoardData {
  const data = newProject();
  withSprint(data);
  data.cardView = defaultCardView(data.properties, null);
  for (const v of data.views) v.isDefault = false;
  data.views.push({
    ...data.views[0],
    id: LIST_ID,
    name: "Backlog",
    kind: "list",
    position: "z0000000",
    isDefault: true,
    ...view,
  });
  return data;
}

async function draw(data: BoardData) {
  const server = serving(data);
  const drawn = await renderWithBoard(<BoardShell initialTask={null} />, data, server.answer);
  await expect.element(byTestId("list-row").first()).toBeVisible();
  return { ...drawn, server: server.server };
}

const listRow = (title: string) => byTestId("list-row").filter({ hasText: title });
/** The cell of a property on a row, found by what a reader hears. */
const cellOf = (title: string, property: string) =>
  listRow(title).getByRole("button", { name: new RegExp(`^${property} of `) });
const cellBox = () => byTestId("cell-box");
const rect = (locator: Locator) => (locator.element() as HTMLElement).getBoundingClientRect();
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const middle = (locator: Locator) => {
  const r = rect(locator);
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
};

/** The open box lies whole inside the window. */
function inWindow(locator: Locator) {
  const r = rect(locator);
  expect(r.left).toBeGreaterThanOrEqual(0);
  expect(r.top).toBeGreaterThanOrEqual(0);
  expect(r.right).toBeLessThanOrEqual(document.documentElement.clientWidth);
  expect(r.bottom).toBeLessThanOrEqual(window.innerHeight);
}

describe("A value changed in its own cell", () => {
  test("a press on Status opens its menu under the cell, and a pick writes that one task", async () => {
    const data = project();
    const task = withTask(data, "Tidy the backlog", { Status: "Todo" });
    withTask(data, "Another thing", { Status: "Todo" });
    const status = propertyOf(data, "Status");
    const { sent } = await draw(data);

    const cell = cellOf("Tidy the backlog", "Status");
    await expect.element(cell).toHaveAccessibleName(`Status of ${task.key}, Todo`);
    await expect.element(cell).toHaveAttribute("tabindex", "-1");
    await cell.click();

    await expect.element(cellBox()).toBeVisible();
    /* Under the cell, on its left edge. */
    const under = rect(cell);
    const box = rect(cellBox());
    expect(Math.abs(box.left - under.left)).toBeLessThan(2);
    expect(box.top).toBeGreaterThanOrEqual(under.bottom);
    expect(box.top - under.bottom).toBeLessThan(8);
    inWindow(cellBox());
    await expect.element(cell).toHaveAttribute("data-open", "true");

    /* The find box has the focus, and the highlight starts on the value. */
    const find = cellBox().getByRole("combobox");
    await expect.element(find).toHaveFocus();
    await expect
      .element(cellBox().getByRole("option", { name: /Todo/ }))
      .toHaveAttribute("data-at", "true");
    await gone(byTestId("task-panel"));

    await userEvent.keyboard("{ArrowDown}{Enter}");
    await gone(cellBox());
    await expect.poll(() => sent("PUT", VALUE).length).toBe(1);
    expect(sent("PUT", VALUE)[0]).toMatchObject({
      path: `/api/tasks/${task.id}/values/${status.id}`,
      body: { value: optionOf(data, "Status", "In Progress") },
    });
    await expect.element(cell).toHaveAccessibleName(`Status of ${task.key}, In Progress`);
    /* No panel, and the focus is on the row. */
    await gone(byTestId("task-panel"));
    await expect.element(listRow("Tidy the backlog")).toHaveFocus();
  });

  test("Priority opens as the menu, not the panel's row of buttons, and typing narrows", async () => {
    const data = project();
    const task = withTask(data, "Short select");
    const { sent } = await draw(data);

    const cell = cellOf("Short select", "Priority");
    await expect.element(cell).toHaveAccessibleName(`Priority of ${task.key}, No priority`);
    await cell.click();
    await expect.element(cellBox().getByRole("combobox")).toHaveFocus();
    await expect.element(cellBox().getByRole("option", { name: /No priority/ })).toBeVisible();
    await userEvent.keyboard("urg");
    await expect
      .element(cellBox().getByRole("option", { name: /Urgent/ }))
      .toHaveAttribute("data-at", "true");
    await expect.element(cellBox().getByRole("option", { name: /High/ })).not.toBeInTheDocument();
    await userEvent.keyboard("{Enter}");
    await gone(cellBox());
    await expect.poll(() => sent("PUT", VALUE).length).toBe(1);
    expect(sent("PUT", VALUE)[0].body).toEqual({ value: optionOf(data, "Priority", "Urgent") });
  });

  test("an empty Assignee opens the people with their faces, and a press on one writes it", async () => {
    const data = project();
    const task = withTask(data, "Nobody yet");
    const assignee = propertyOf(data, "Assignee");
    const { sent } = await draw(data);

    const cell = cellOf("Nobody yet", "Assignee");
    await expect.element(cell).toHaveAccessibleName(`Assignee of ${task.key}, Unassigned`);
    await cell.click();
    const me = cellBox().getByRole("option", { name: new RegExp(ME.name) });
    await expect.element(me).toBeVisible();
    expect(
      me.element().querySelector('[data-testid="avatar"], svg, img, span span'),
    ).not.toBeNull();
    await me.click();
    await gone(cellBox());
    await expect.poll(() => sent("PUT", VALUE).length).toBe(1);
    expect(sent("PUT", VALUE)[0]).toMatchObject({
      path: `/api/tasks/${task.id}/values/${assignee.id}`,
      body: { value: ME.id },
    });
    await expect.element(cell).toHaveAccessibleName(`Assignee of ${task.key}, ${ME.name}`);
    await gone(byTestId("task-panel"));
  });

  test("a Sprint cell opens its sprints, and a pick writes it", async () => {
    const data = project();
    withTask(data, "Plan it");
    const { sent } = await draw(data);

    await cellOf("Plan it", "Sprint").click();
    await cellBox()
      .getByRole("option", { name: /Sprint 2/ })
      .click();
    await gone(cellBox());
    await expect.poll(() => sent("PUT", VALUE).length).toBe(1);
    expect(sent("PUT", VALUE)[0].body).toEqual({ value: "00000000-0000-4000-8000-0000000005b2" });
    await gone(byTestId("task-panel"));
  });

  test("a Due cell opens the date box ready to type, and Enter saves it", async () => {
    const data = project();
    const task = withTask(data, "Has a day");
    const due = propertyOf(data, "Due");
    const { sent } = await draw(data);

    const cell = cellOf("Has a day", "Due");
    await expect.element(cell).toHaveAccessibleName(`Due of ${task.key}, No due`);
    await cell.click();
    const box = cellBox().getByLabelText("Due");
    await expect.element(box).toHaveFocus();
    await box.fill("2027-03-14");
    await userEvent.keyboard("{Enter}");
    await gone(cellBox());
    await expect.poll(() => sent("PUT", VALUE).length).toBe(1);
    expect(sent("PUT", VALUE)[0]).toMatchObject({
      path: `/api/tasks/${task.id}/values/${due.id}`,
      body: { value: "2027-03-14" },
    });
    await expect.element(listRow("Has a day")).toHaveFocus();
    await gone(byTestId("task-panel"));
  });

  test("a date box stays open, and saves nothing, when the window loses the focus", async () => {
    const data = project();
    withTask(data, "Window switched");
    const { sent } = await draw(data);

    await cellOf("Window switched", "Due").click();
    const box = cellBox().getByLabelText("Due");
    await expect.element(box).toHaveFocus();
    await box.fill("2027-03-14");
    /* The window goes to another app: the box hears a blur and the
       document no longer has the focus. */
    const hasFocus = document.hasFocus;
    document.hasFocus = () => false;
    try {
      box.element().dispatchEvent(new FocusEvent("blur"));
      box.element().dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
      await pause(150);
    } finally {
      document.hasFocus = hasFocus;
    }
    await expect.element(cellBox()).toBeVisible();
    await expect.element(box).toHaveValue("2027-03-14");
    expect(sent("PUT", VALUE)).toHaveLength(0);

    /* Back in the window, Enter still saves the day once. */
    (box.element() as HTMLInputElement).focus();
    await userEvent.keyboard("{Enter}");
    await gone(cellBox());
    await expect.poll(() => sent("PUT", VALUE).length).toBe(1);
    expect(sent("PUT", VALUE)[0].body).toEqual({ value: "2027-03-14" });
  });

  test("a day typed is saved once by a press outside, and not at all by Escape", async () => {
    const data = project();
    withTask(data, "Day by Escape");
    withTask(data, "Day by a press");
    const { sent } = await draw(data);

    await cellOf("Day by Escape", "Due").click();
    await expect.element(cellBox().getByLabelText("Due")).toHaveFocus();
    await cellBox().getByLabelText("Due").fill("2027-03-14");
    await userEvent.keyboard("{Escape}");
    await gone(cellBox());
    await expect.element(listRow("Day by Escape")).toHaveFocus();
    await pause(150);
    expect(sent("PUT", VALUE)).toHaveLength(0);

    await cellOf("Day by a press", "Due").click();
    await expect.element(cellBox().getByLabelText("Due")).toHaveFocus();
    await cellBox().getByLabelText("Due").fill("2027-04-01");
    await byTestId("board-crumb").click();
    await gone(cellBox());
    await expect.poll(() => sent("PUT", VALUE).length).toBe(1);
    expect(sent("PUT", VALUE)[0].body).toEqual({ value: "2027-04-01" });
    await pause(150);
    expect(sent("PUT", VALUE)).toHaveLength(1);
  });

  test("a press on the title, a Labels cell or a cell the task does not carry opens the task", async () => {
    const data = project();
    const status = propertyOf(data, "Status");
    /* Priority is carried only while Status is In Progress. */
    propertyOf(data, "Priority").config = {
      when: { propertyId: status.id, optionIds: [optionOf(data, "Status", "In Progress")] },
    };
    withTask(data, "Open me", { Status: "Todo" });
    await draw(data);

    /* The cell is plain: no button, so a press opens the task. */
    await expect.element(cellOf("Open me", "Priority")).not.toBeInTheDocument();
    await expect.element(cellOf("Open me", "Labels")).not.toBeInTheDocument();

    const labels = page.elementLocator(
      listRow("Open me")
        .element()
        .querySelector(`[data-column="${propertyOf(data, "Labels").id}"]`)!,
    );
    await expect.element(labels).not.toHaveAttribute("role");
    await labels.click();
    await expect.element(byTestId("task-title")).toHaveTextContent("Open me");
    await gone(cellBox());
    await page.getByRole("button", { name: "Close task" }).click();
    await gone(byTestId("task-panel"));

    await listRow("Open me").getByTestId("list-row-title").click();
    await expect.element(byTestId("task-title")).toHaveTextContent("Open me");
    await gone(cellBox());
  });

  test("Escape closes only the box: the open task and the picks stay, and the focus is on the row", async () => {
    const data = project();
    withTask(data, "Open one", { Status: "Todo" });
    withTask(data, "Picked one", { Status: "Todo" });
    const { sent } = await draw(data);

    await listRow("Picked one").getByTestId("list-pick").click();
    await expect.element(byTestId("pick-bar")).toBeVisible();
    await listRow("Open one").getByTestId("list-row-title").click();
    await expect.element(byTestId("task-title")).toHaveTextContent("Open one");

    await cellOf("Open one", "Status").click();
    await expect.element(cellBox()).toBeVisible();
    /* The panel stays on its task. */
    await expect.element(byTestId("task-title")).toHaveTextContent("Open one");
    /* Keys typed in the box are its own: `x` picks nothing. */
    await userEvent.keyboard("x");
    await expect.element(cellBox().getByRole("combobox")).toHaveValue("x");
    await userEvent.keyboard("{Escape}");
    await gone(cellBox());
    await expect.element(listRow("Open one")).toHaveFocus();
    await expect.element(byTestId("task-panel")).toBeVisible();
    await expect.element(byTestId("pick-bar")).toBeVisible();
    await expect.element(listRow("Picked one")).toHaveAttribute("data-picked", "true");
    await expect.element(listRow("Open one")).not.toHaveAttribute("data-picked", "true");
    expect(sent("PUT", VALUE)).toHaveLength(0);
  });

  test("with a task open, a pick shows the new value in the panel and on the row", async () => {
    const data = project();
    withTask(data, "Both show it", { Status: "Todo" });
    await draw(data);

    await listRow("Both show it").getByTestId("list-row-title").click();
    await expect.element(byTestId("task-title")).toHaveTextContent("Both show it");
    await cellOf("Both show it", "Status").click();
    await cellBox().getByRole("option", { name: /Done/ }).click();
    await gone(cellBox());
    await expect.element(cellOf("Both show it", "Status")).toHaveAccessibleName(/, Done$/);
    await expect
      .element(byTestId("task-panel").getByRole("button", { name: /Status Done/ }))
      .toBeVisible();
  });

  test("with rows picked, a pick changes only its own row, and the picks stay", async () => {
    const data = project();
    const one = withTask(data, "Row one", { Status: "Todo" });
    withTask(data, "Row two", { Status: "Todo" });
    const { sent } = await draw(data);

    await listRow("Row one").getByTestId("list-pick").click();
    await listRow("Row two").getByTestId("list-pick").click();
    await cellOf("Row one", "Status").click();
    await cellBox().getByRole("option", { name: /Ready/ }).click();
    await expect.poll(() => sent("PUT", VALUE).length).toBe(1);
    expect(sent("PUT", VALUE)[0].path).toContain(one.id);
    await expect.element(listRow("Row one")).toHaveAttribute("data-picked", "true");
    await expect.element(listRow("Row two")).toHaveAttribute("data-picked", "true");
  });

  test("a second press on the cell shuts it, and a press on another cell opens that one at once", async () => {
    const data = project();
    withTask(data, "Two cells", { Status: "Todo" });
    await draw(data);

    await cellOf("Two cells", "Status").click();
    await expect.element(cellBox()).toBeVisible();
    await cellOf("Two cells", "Status").click();
    await gone(cellBox());

    await cellOf("Two cells", "Status").click();
    await expect.element(cellBox().getByRole("listbox", { name: "Status" })).toBeVisible();
    await cellOf("Two cells", "Assignee").click();
    await expect.element(cellBox().getByRole("combobox", { name: "Find a person" })).toHaveFocus();
    await expect.element(cellBox()).toHaveLength(1);
    await gone(byTestId("task-panel"));
  });

  test("a value that would hide others asks first, and Cancel writes nothing", async () => {
    const data = project();
    const status = propertyOf(data, "Status");
    propertyOf(data, "Priority").config = {
      when: { propertyId: status.id, optionIds: [optionOf(data, "Status", "Todo")] },
    };
    withTask(data, "Asks first", { Status: "Todo", Priority: "High" });
    const { sent } = await draw(data);

    await cellOf("Asks first", "Status").click();
    await cellBox().getByRole("option", { name: /Done/ }).click();
    const ask = cellBox().getByTestId("value-confirm");
    await says(ask, "Change Status to Done? Priority loses its value.");
    await ask.getByRole("button", { name: "Cancel" }).click();
    await gone(cellBox());
    await expect.element(listRow("Asks first")).toHaveFocus();
    await pause(100);
    expect(sent("PUT", VALUE)).toHaveLength(0);

    await cellOf("Asks first", "Status").click();
    await cellBox().getByRole("option", { name: /Done/ }).click();
    await cellBox().getByRole("button", { name: "Yes, change" }).click();
    await gone(cellBox());
    await expect.poll(() => sent("PUT", VALUE).length).toBe(1);
    expect(sent("PUT", VALUE)[0].body).toEqual({ value: optionOf(data, "Status", "Done") });
  });

  test("a drag that starts on a cell moves the row and opens no box, and Shift picks the range", async () => {
    const data = project();
    withTask(data, "Aardvark", { Status: "Todo" });
    withTask(data, "Beetle", { Status: "Todo" });
    withTask(data, "Cricket", { Status: "Todo" });
    const { sent } = await draw(data);

    const from = middle(cellOf("Aardvark", "Status"));
    const to = middle(listRow("Cricket"));
    await commands.drag(from, { x: from.x, y: to.y + 4 });
    await expect.poll(() => sent("POST", /\/move$/).length).toBe(1);
    await pause(150);
    await gone(cellBox());
    await gone(byTestId("task-panel"));

    await listRow("Beetle").getByTestId("list-pick").click();
    await cellOf("Cricket", "Status").click({ modifiers: ["Shift"] });
    await gone(cellBox());
    await says(byTestId("pick-bar"), "2 selected");
  });

  test("when a filter hides the row after a pick, the cursor is on the row that took its place", async () => {
    const data = project();
    const status = propertyOf(data, "Status");
    const done = optionOf(data, "Status", "Done");
    data.views.at(-1)!.filters = {
      rules: [{ propertyId: status.id, op: "is_not", values: [done] }],
    };
    withTask(data, "First", { Status: "Todo" });
    withTask(data, "Second", { Status: "Todo" });
    withTask(data, "Third", { Status: "Todo" });
    await draw(data);

    await cellOf("Second", "Status").click();
    await cellBox().getByRole("option", { name: /Done/ }).click();
    await gone(listRow("Second"));
    await expect.element(listRow("Third")).toHaveFocus();
    await expect.element(listRow("Third")).toHaveAttribute("tabindex", "0");

    await cellOf("Third", "Status").click();
    await cellBox().getByRole("option", { name: /Done/ }).click();
    await gone(listRow("Third"));
    await expect.element(listRow("First")).toHaveFocus();

    await cellOf("First", "Status").click();
    await cellBox().getByRole("option", { name: /Done/ }).click();
    await gone(listRow("First"));
    await expect.element(byTestId("list-add")).toHaveFocus();
  });

  test("in a sorted list the row moves at once, the cursor stays with it, and the list does not scroll", async () => {
    const data = project();
    const priority = propertyOf(data, "Priority");
    data.views.at(-1)!.sort = { columnId: priority.id, direction: "asc" };
    for (let n = 1; n <= 40; n++)
      withTask(data, `Low ${String(n).padStart(2, "0")}`, { Priority: "Low" });
    await draw(data);
    const scroller = listRow("Low 01").element().closest("[class*=listScroll]")! as HTMLElement;
    /* The middle of a list that scrolls. */
    expect(scroller.scrollHeight).toBeGreaterThan(scroller.clientHeight * 1.5);
    listRow("Low 30").element().scrollIntoView({ block: "center" });
    await pause(50);
    const top = scroller.scrollTop;
    expect(top).toBeGreaterThan(0);

    /* Urgent sorts first, far above the window. */
    await cellOf("Low 30", "Priority").click();
    await cellBox()
      .getByRole("option", { name: /Urgent/ })
      .click();
    await gone(cellBox());
    await expect
      .poll(() => byTestId("list-row").first().getByTestId("list-row-title").element().textContent)
      .toBe("Low 30");
    await expect.element(listRow("Low 30")).toHaveFocus();
    await expect.element(listRow("Low 30")).toHaveAttribute("tabindex", "0");
    await pause(150);
    expect(scroller.scrollTop).toBe(top);
  });

  test("in a list of parts under their parent, a part and a parent each change alone, and nothing folds", async () => {
    const data = project({ nested: true });
    const epic = withTask(data, "The parent", { Status: "Todo" });
    const part = withTask(data, "A part", { Status: "Todo" });
    const other = withTask(data, "Folded parent", { Status: "Todo" });
    const hidden = withTask(data, "Hidden part", { Status: "Todo" });
    part.parentId = epic.id;
    hidden.parentId = other.id;
    epic.parts = { done: 0, total: 1 };
    other.parts = { done: 0, total: 1 };
    const priority = propertyOf(data, "Priority");
    const { sent } = await draw(data);

    const toggle = (key: string) =>
      page.getByRole("button", { name: new RegExp(`(Show|Fold) the parts of ${key}$`) });
    await toggle(epic.key).click();
    await expect.element(listRow("A part")).toBeVisible();
    await expect.element(listRow("Hidden part")).not.toBeInTheDocument();

    await cellOf("A part", "Priority").click();
    await cellBox().getByRole("option", { name: /High/ }).click();
    await expect.poll(() => sent("PUT", VALUE).length).toBe(1);
    expect(sent("PUT", VALUE)[0].path).toBe(`/api/tasks/${part.id}/values/${priority.id}`);

    await cellOf("The parent", "Priority").click();
    await cellBox().getByRole("option", { name: /Low/ }).click();
    await expect.poll(() => sent("PUT", VALUE).length).toBe(2);
    expect(sent("PUT", VALUE)[1].path).toBe(`/api/tasks/${epic.id}/values/${priority.id}`);

    await cellOf("Folded parent", "Priority").click();
    await cellBox()
      .getByRole("option", { name: /Medium/ })
      .click();
    await expect.poll(() => sent("PUT", VALUE).length).toBe(3);
    expect(sent("PUT", VALUE)[2].path).toBe(`/api/tasks/${other.id}/values/${priority.id}`);

    /* The open parent stays open, the folded one folded, and no task opened. */
    await expect.element(toggle(epic.key)).toHaveAttribute("aria-expanded", "true");
    await expect.element(toggle(other.key)).toHaveAttribute("aria-expanded", "false");
    await expect.element(listRow("A part")).toBeVisible();
    await expect.element(listRow("Hidden part")).not.toBeInTheDocument();
    await gone(byTestId("task-panel"));
  });

  test("a box whose task somebody else took off the list goes, and writes nothing", async () => {
    const data = project();
    const task = withTask(data, "Taken away");
    withTask(data, "Stays");
    const { sent, ring, server } = await draw(data);

    await cellOf("Taken away", "Due").click();
    await cellBox().getByLabelText("Due").fill("2027-03-14");
    server.tasks = server.tasks.filter((t) => t.id !== task.id);
    ring();
    await gone(listRow("Taken away"));
    await gone(cellBox());
    await pause(150);
    expect(sent("PUT", VALUE)).toHaveLength(0);
  });

  test("a box whose property somebody else deleted goes, and writes nothing", async () => {
    const data = project();
    withTask(data, "Keeps its row");
    const { sent, ring, server } = await draw(data);
    const due = propertyOf(data, "Due");

    await cellOf("Keeps its row", "Due").click();
    await cellBox().getByLabelText("Due").fill("2027-03-14");
    server.properties = server.properties.filter((p) => p.id !== due.id);
    ring();
    await expect.element(cellOf("Keeps its row", "Due")).not.toBeInTheDocument();
    await gone(cellBox());
    await pause(150);
    expect(sent("PUT", VALUE)).toHaveLength(0);
    await expect.element(listRow("Keeps its row")).toBeVisible();
  });

  test("a row holds no button inside a button, and its cells are outside the Tab order", async () => {
    const data = project();
    withTask(data, "Reads well", { Status: "Todo" });
    await draw(data);

    for (const row of byTestId("list-row").elements()) {
      expect(controlsInsideButtons(row)).toEqual([]);
    }
    expect(document.querySelectorAll('[data-testid="list-row"][tabindex="0"]')).toHaveLength(1);
    const cells = listRow("Reads well").element().querySelectorAll("[data-cell]");
    expect(cells.length).toBeGreaterThanOrEqual(5);
    for (const cell of cells) {
      expect(cell.getAttribute("tabindex")).toBe("-1");
    }
  });

  test("at 1440 px a box at the foot of the window opens above its cell, whole", async () => {
    const data = project();
    for (let n = 1; n <= 30; n++) withTask(data, `Task ${String(n).padStart(2, "0")}`);
    await draw(data);

    /* A row at the foot of the window: the box opens above its cell. */
    listRow("Task 30").element().scrollIntoView({ block: "end" });
    await cellOf("Task 30", "Assignee").click();
    await expect.element(cellBox().getByRole("combobox")).toHaveFocus();
    await pause(50);
    inWindow(cellBox());
    expect(rect(cellBox()).bottom).toBeLessThanOrEqual(rect(cellOf("Task 30", "Assignee")).top);
  });

  test("at 390 px the box moves left to stay inside the window", async () => {
    await page.viewport(390, 780);
    const data = project();
    for (let n = 1; n <= 3; n++) withTask(data, `Task ${String(n).padStart(2, "0")}`);
    await draw(data);

    /* The list scrolled to its right end puts the last cell at the edge. */
    const scroller = listRow("Task 01").element().closest("[class*=listScroll]")!;
    scroller.scrollLeft = scroller.scrollWidth;
    await pause(50);
    const cell = cellOf("Task 01", "Sprint");
    await cell.click();
    await expect.element(cellBox().getByRole("combobox")).toHaveFocus();
    await pause(50);
    inWindow(cellBox());
    expect(rect(cellBox()).top).toBeGreaterThanOrEqual(rect(cell).bottom);
  });
});
