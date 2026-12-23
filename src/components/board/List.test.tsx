import { afterEach, beforeAll, describe, expect, test } from "vitest";
import { commands, page, userEvent, type Locator } from "vitest/browser";
import { defaultCardView } from "@/lib/card-view";
import { rankBetween } from "@/lib/rank";
import type { BoardData, TaskDTO, ViewDTO } from "@/lib/types";
import {
  detailOf,
  newProject,
  optionOf,
  propertyOf,
  renderWithBoard,
  withPhases,
  withTask,
  type Answer,
  type Sent,
} from "@/test/board";
import { controlsInsideButtons } from "@/test/a11y";
import { ViewsPanel } from "@/components/settings/ViewsPanel";
import { BoardShell } from "./BoardApp";
import { loadColumnsPanel } from "./warm";

/*
 * What a list draws, and what a press, a key or a heading sends. Each test
 * here was a test of `e2e/list.spec.ts`, and its name is the name it had
 * there. The drag the board sees, the order that holds across a reload, and
 * the walks with `@smoke` on them stayed end to end. What the views route
 * keeps when a view changes kind is `views-route.test.ts`.
 */

const LENS = /^\/api\/views\/[0-9a-f-]+\/lens$/;
const VIEW = /^\/api\/views\/[0-9a-f-]+$/;
const VIEWS = /^\/api\/projects\/[0-9a-f-]+\/views$/;
const TASKS = /^\/api\/projects\/[0-9a-f-]+\/tasks$/;
const MOVE = /^\/api\/tasks\/[0-9a-f-]+\/move$/;
const ROW_ORDER = /^\/api\/projects\/[0-9a-f-]+\/row-order$/;

const LIST_ID = "00000000-0000-4000-8000-777777777777";

/**
 * The server, as far as a list reads it: a task made is answered and then
 * opens, a task asked for is the one on the board, a view made comes back,
 * and a move answers the rank it wrote.
 */
function serving(data: BoardData): Answer {
  let server: BoardData = structuredClone(data);
  let made = 900;
  return ({ method, path, body }) => {
    if (method === "GET" && path.endsWith("/board")) return { body: server };
    if (method === "POST" && TASKS.test(path)) {
      const sent = body as { title: string; values: Record<string, string> };
      made += 1;
      const last = [...server.tasks].sort((a, b) => (a.position < b.position ? -1 : 1)).at(-1);
      const task: TaskDTO = {
        id: `00000000-0000-4000-8000-000000000${made}`,
        number: made,
        key: `${data.project.key}-${made}`,
        title: sent.title,
        description: "",
        position: rankBetween(last?.position, null),
        createdAt: "2026-10-08T10:00:00.000Z",
        updatedAt: "2026-10-08T10:00:00.000Z",
        archivedAt: null,
        values: sent.values ?? {},
        checklistTotal: 0,
        checklistDone: 0,
        commentCount: 0,
        blockedBy: [],
        parts: null,
        parentId: null,
      };
      server = { ...server, tasks: [...server.tasks, task] };
      return { body: { task } };
    }
    const asked = /^\/api\/tasks\/([0-9a-f-]+)$/.exec(path);
    if (method === "GET" && asked) {
      const task = server.tasks.find((t) => t.id === asked[1]);
      if (task) return { body: { task: detailOf(task) } };
    }
    if (method === "POST" && MOVE.test(path)) {
      const id = path.split("/")[3];
      const { beforeId, afterId } = body as { beforeId: string | null; afterId: string | null };
      const others = [...server.tasks]
        .sort((a, b) => (a.position < b.position ? -1 : 1))
        .filter((t) => t.id !== id);
      const at = others.findIndex((t) => t.id === (beforeId ?? afterId));
      const position = beforeId
        ? rankBetween(others[at - 1]?.position, others[at].position)
        : rankBetween(others[at].position, others[at + 1]?.position);
      server = {
        ...server,
        tasks: server.tasks.map((t) => (t.id === id ? { ...t, position } : t)),
      };
      return { body: { position } };
    }
    if (method === "POST" && VIEWS.test(path)) {
      const { name, kind, groupById } = body as Pick<ViewDTO, "name" | "kind" | "groupById">;
      const view: ViewDTO = {
        ...server.views[0],
        id: LIST_ID,
        name,
        kind,
        groupById,
        position: "z0000000",
        isDefault: false,
        filters: { rules: [] },
        lens: { rules: [] },
        sort: null,
        lensSort: null,
        lensWidths: {},
        lensBoardWidth: 272,
        startFolded: [],
        cardView: null,
      };
      server = { ...server, views: [...server.views, view] };
      return { body: { view } };
    }
  };
}

/** A list view called `name`, which the board opens on. */
function withList(data: BoardData, name: string) {
  for (const view of data.views) view.isDefault = false;
  data.views.push({
    ...data.views[0],
    id: LIST_ID,
    name,
    kind: "list",
    position: "z0000000",
    isDefault: true,
  });
}

/** The board this file works on: three tasks, in a known order. */
function threeTasks(data: BoardData) {
  withTask(data, "First thing", { Status: "Todo" });
  withTask(data, "Second thing", { Status: "Todo" });
  withTask(data, "Third thing", { Status: "Backlog" });
}

function draw(data: BoardData) {
  return renderWithBoard(<BoardShell initialTask={null} />, data, serving(data));
}

const byTestId = (id: string) => page.getByTestId(id);
const listRow = (title: string) => byTestId("list-row").filter({ hasText: title });
const listHead = (name: string) =>
  byTestId("list-head-cell").filter({
    has: byTestId("list-head-name").filter({ hasText: new RegExp(`^${name}$`, "i") }),
  });
const column = (name: string) =>
  byTestId("column").filter({
    has: byTestId("column-name").filter({ hasText: new RegExp(`^${name}$`, "i") }),
  });
const viewKind = (kind: "Board" | "List") =>
  page
    .getByRole("group", { name: "What the new view shows" })
    .getByRole("button", { name: kind, exact: true });

/** The words of every match, top to bottom. */
const texts = (locator: Locator) => locator.elements().map((el) => el.textContent?.trim() ?? "");

/** The titles of the list, top to bottom, without the row a drag lifts. */
const listOrder = () => texts(byTestId("list-row").getByTestId("list-row-title"));

const html = (locator: Locator) => locator.element() as HTMLElement;
const headSlot = (name: string) => byTestId("list-head-slot").filter({ has: listHead(name) });
const edgeOf = (name: string) => headSlot(name).getByTestId("list-head-edge");
const widthOf = (locator: Locator) => Math.round(html(locator).getBoundingClientRect().width);
const middle = (locator: Locator) => {
  const r = html(locator).getBoundingClientRect();
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
};
/** The names of the headings, left to right. */
const headOrder = () => texts(byTestId("list-head-name"));
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function gone(locator: Locator) {
  await expect.element(locator).not.toBeInTheDocument();
}

/** Waits until `count` requests of one kind have gone out. */
async function wrote(sent: () => Sent[], count: number) {
  await expect.poll(() => sent().length).toBe(count);
}

/** The element's words hold `text`. `toHaveTextContent` asks for all of them. */
async function says(locator: Locator, text: string) {
  await expect.poll(() => locator.element().textContent ?? "").toContain(text);
}

/** A heading pressed, and the lens it writes. */
async function press(sent: () => Sent[], name: string) {
  const before = sent().length;
  await listHead(name).click();
  await wrote(sent, before + 1);
}

/** The e2e helper `addFilter`: a rule of my own, one value. */
async function addFilter(property: string, value: string) {
  await byTestId("filter-button").click();
  await byTestId("filter-search").fill(property);
  await userEvent.keyboard("{Enter}");
  await byTestId("filter-box").fill(value);
  await userEvent.keyboard("{Enter}");
  await userEvent.keyboard("{Escape}");
  await gone(byTestId("filter-menu"));
}

/** How far the page can be pushed sideways. A phone has nowhere to push it. */
function overflow(): number {
  const doc = document.documentElement;
  return Math.max(doc.scrollWidth - doc.clientWidth, 0);
}

afterEach(async () => {
  await page.viewport(1440, 900);
});

describe("A list view", () => {
  test("does not ask what to group by, because it groups nothing", async () => {
    await draw(newProject());

    await page.getByRole("button", { name: "New view" }).click();
    await expect.element(page.getByText("Columns by")).toBeVisible();

    await viewKind("List").click();
    await gone(page.getByText("Columns by"));
    await expect
      .element(page.getByText("One row for each task, in the order the board already has."))
      .toBeVisible();

    // And back again: the question returns with its answer still chosen.
    await viewKind("Board").click();
    await expect.element(page.getByText("Columns by")).toBeVisible();
  });

  /* The spec took Priority off in Settings and opened the list again. Here
     the card view arrives as the next read of the board would bring it. */
  test("carries the same chips a card does, and follows the card view", async () => {
    const data = newProject();
    withTask(data, "Wears a priority", { Status: "Todo", Priority: "Urgent" });
    withList(data, "Rows");
    const first = await draw(data);
    await expect.element(listRow("Wears a priority").getByText("Urgent")).toBeVisible();
    await first.screen.unmount();

    // Take Priority off the card and it leaves the list too: one card view,
    // two drawings.
    const priority = propertyOf(data, "Priority").id;
    data.cardView = {
      ...data.cardView,
      rows: {
        ...data.cardView.rows,
        [priority]: { ...data.cardView.rows[priority], place: "off" },
      },
    };
    await draw(data);
    await expect.element(listRow("Wears a priority")).toBeVisible();
    await gone(listRow("Wears a priority").getByText("Urgent"));
  });

  /* The screen half. That the view keeps its grouping property is the views
     route's, in `views-route.test.ts`. */
  test("keeps its columns when it becomes a board and comes back", async () => {
    const data = withPhases(newProject());
    const phases = data.views.find((v) => v.name === "Phases")!;
    const { sent } = await renderWithBoard(<ViewsPanel />, data);

    const kind = page.getByLabelText("How the view Phases shows");
    const grouping = page.getByLabelText("Grouping property of the view Phases");
    const choose = async (select: Locator, label: string) => {
      const list = select.element().getAttribute("aria-controls");
      await select.click();
      await page
        .elementLocator(document.getElementById(list!)!)
        .getByRole("option", { name: label, exact: true })
        .click();
    };

    await expect.element(kind).toHaveAttribute("data-value", "board");
    await expect.element(grouping).toHaveAttribute("data-value", phases.groupById!);

    // Becoming a list takes the question away and asks nothing before it does.
    await choose(kind, "List");
    await wrote(() => sent("PATCH", VIEW), 1);
    expect(sent("PATCH", VIEW)[0].body).toEqual({ kind: "list" });
    await gone(grouping);
    await gone(page.getByRole("button", { name: /^Yes, / }));

    // And back: the same property, remembered.
    await choose(kind, "Board");
    await wrote(() => sent("PATCH", VIEW), 2);
    expect(sent("PATCH", VIEW)[1].body).toEqual({ kind: "board" });
    await expect.element(grouping).toHaveAttribute("data-value", phases.groupById!);
  });

  test("has one tab stop, and the arrow keys walk it", async () => {
    const data = newProject();
    threeTasks(data);
    withList(data, "Keys");
    await draw(data);

    // dnd-kit hands every row a stop. The list keeps one.
    await expect.element(listRow("First thing")).toBeVisible();
    expect(document.querySelectorAll('[data-testid="list-row"][tabindex="0"]')).toHaveLength(1);

    await listRow("First thing").click();
    await page.getByRole("button", { name: "Close task" }).click();
    html(listRow("First thing")).focus();

    await userEvent.keyboard("{ArrowDown}");
    await expect.element(listRow("Second thing")).toHaveFocus();
    await userEvent.keyboard("{End}");
    await expect.element(listRow("Third thing")).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(listRow("Third thing")).toHaveFocus(); // nothing wraps
    await userEvent.keyboard("{Home}");
    await expect.element(listRow("First thing")).toHaveFocus();

    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByRole("tab", { name: /^Comments/ })).toBeVisible();
  });

  test("n opens the composer at the end", async () => {
    const data = newProject();
    withTask(data, "One row", { Status: "Todo" });
    withList(data, "Rows");
    const { sent } = await draw(data);

    html(listRow("One row")).focus();
    await userEvent.keyboard("n");
    const input = page.getByPlaceholder("What needs doing?");
    await expect.element(input).toHaveFocus();
    await input.fill("Made with n");
    await userEvent.keyboard("{Enter}");
    await wrote(() => sent("POST", TASKS), 1);
    await expect.element(listRow("Made with n")).toBeVisible();
  });

  test("moves a row with the keyboard alone", async () => {
    const data = newProject();
    threeTasks(data);
    withList(data, "Lift");
    const { sent } = await draw(data);
    const [first, second] = data.tasks;

    html(listRow("First thing")).focus();
    await userEvent.keyboard(" ");
    const overlay = byTestId("list-row-overlay");
    await expect.element(overlay).toBeVisible();
    // dnd-kit measures the rows in an effect that runs after the lift, and
    // the arrow key needs those measurements. So wait as a person waits.
    await pause(150);

    // A list reorders by transform and its DOM order does not change, so the
    // thing to wait for is the lifted row arriving over the row below it.
    const lifted = overlay.element().getBoundingClientRect().y;
    await userEvent.keyboard("{ArrowDown}");
    await expect
      .poll(() => overlay.element().getBoundingClientRect().y)
      .toBeGreaterThan(lifted + 8);

    await userEvent.keyboard(" ");
    await wrote(() => sent("POST", MOVE), 1);
    expect(sent("POST", MOVE)[0].path).toBe(`/api/tasks/${first.id}/move`);
    expect(sent("POST", MOVE)[0].body).toMatchObject({ afterId: second.id });

    await expect.poll(listOrder).toEqual(["Second thing", "First thing", "Third thing"]);
    // Dropping must not also open the task.
    await gone(byTestId("task-panel"));
  });

  test("a task added under a filter is not hidden by it", async () => {
    const data = newProject();
    withTask(data, "Already here", { Status: "Todo", Priority: "Urgent" });
    withList(data, "Urgent only");
    const { sent } = await draw(data);

    await addFilter("Priority", "Urgent");
    await expect.element(byTestId("task-count")).toHaveTextContent("1 task");

    // The composer says what it is about to write, and then writes it, so the
    // new row survives the filter it was born into.
    await byTestId("list-add").click();
    await expect.element(page.getByText("sets Priority Urgent")).toBeVisible();
    await page.getByPlaceholder("What needs doing?").fill("Born urgent");
    await userEvent.keyboard("{Enter}");

    await wrote(() => sent("POST", TASKS), 1);
    const values = (sent("POST", TASKS)[0].body as { values: Record<string, string> }).values;
    expect(values[propertyOf(data, "Priority").id]).toBe(optionOf(data, "Priority", "Urgent"));
    await expect.element(listRow("Born urgent")).toBeVisible();
    // Both pass, so the strip has no "of" to report.
    await expect.element(byTestId("task-count")).toHaveTextContent("2 tasks");
  });

  test("the composer does not name a value that Shown when hides", async () => {
    const data = newProject();
    const priority = propertyOf(data, "Priority");
    const type = {
      ...priority,
      id: "00000000-0000-4000-8000-00000000a001",
      name: "Type",
      position: "a0000099",
      options: ["Bug", "Story"].map((name, i) => ({
        ...priority.options[0],
        id: `00000000-0000-4000-8000-00000000b00${i}`,
        name,
        position: `a000000${i}`,
      })),
      config: {},
    };
    data.properties.push(type);
    const bug = type.options[0].id;
    priority.config = { when: { propertyId: type.id, optionIds: [bug] } };
    withTask(data, "Already here", { Status: "Todo", Priority: "Urgent" }).values[type.id] = bug;
    withList(data, "Urgent only");
    data.views.find((v) => v.id === LIST_ID)!.filters = {
      rules: [
        { propertyId: priority.id, op: "is", values: [optionOf(data, "Priority", "Urgent")] },
      ],
    };
    const { sent } = await draw(data);

    // A new task has no Type, so Priority does not show on it: the server
    // would drop the value, and the composer neither says it nor sends it.
    await byTestId("list-add").click();
    const input = page.getByPlaceholder("What needs doing?");
    await expect.element(input).toHaveFocus();
    expect(document.body.textContent).not.toContain("sets Priority Urgent");
    await input.fill("No type yet");
    await userEvent.keyboard("{Enter}");
    await wrote(() => sent("POST", TASKS), 1);
    const values = (sent("POST", TASKS)[0].body as { values: Record<string, string> }).values;
    expect(values).not.toHaveProperty(priority.id);
  });

  test("an Enter that ends a composed word makes no task", async () => {
    const data = newProject();
    withTask(data, "One row", { Status: "Todo" });
    withList(data, "Rows");
    const { sent } = await draw(data);

    await byTestId("list-add").click();
    const input = page.getByPlaceholder("What needs doing?");
    await expect.element(input).toHaveFocus();
    await input.fill("日本語");
    // The Enter a Japanese keyboard takes to settle the word, and the one
    // Safari sends just after it, with only the key code to say so.
    for (const init of [{ isComposing: true }, { keyCode: 229 }]) {
      html(input).dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...init }),
      );
    }
    await pause(200);
    expect(sent("POST", TASKS)).toEqual([]);
    await expect.element(input).toHaveValue("日本語");

    // A plain Enter after it still sends the box.
    await userEvent.keyboard("{Enter}");
    await wrote(() => sent("POST", TASKS), 1);
  });

  test("still offers a row to add when a filter hides everything", async () => {
    const data = newProject();
    withTask(data, "The only one", { Status: "Todo" });
    withList(data, "Nothing");
    await draw(data);

    await addFilter("Priority", "Urgent");

    await expect.element(page.getByText("No task passes the filter.")).toBeVisible();
    await gone(byTestId("list-row"));
    // The header and the way out both stay.
    await expect.element(byTestId("list-head")).toBeVisible();
    await expect.element(byTestId("list-add")).toBeVisible();
  });

  /* The project the spec made by deleting in Settings is drawn here as it is
     left. That the server makes a list with nothing to group by is the views
     route's, in `views-route.test.ts`. */
  test("can be made on a project with nothing to group by", async () => {
    const data = newProject();
    const deleted = new Set(["Status", "Assignee"]);
    data.properties = data.properties.filter((p) => !deleted.has(p.name));
    data.views = data.views
      .filter((v) => v.name !== "List")
      .map((v) => ({ ...v, kind: "list" as const, groupById: null }));
    data.cardView = defaultCardView(data.properties, null);
    const { sent } = await draw(data);
    await expect.element(byTestId("list-view")).toBeVisible();

    // The + used to be a dead end here. A list needs no property to group by.
    await page.getByRole("button", { name: "New view" }).click();
    await page.getByLabelText("Name of the new view").fill("Second list");
    await viewKind("List").click();
    await page.getByRole("button", { name: "Create view" }).click();
    await wrote(() => sent("POST", VIEWS), 1);
    expect(sent("POST", VIEWS)[0].body).toMatchObject({ name: "Second list", kind: "list" });
    await expect.element(byTestId("view-pill").filter({ hasText: "Second list" })).toBeVisible();
    await expect.element(byTestId("list-view")).toBeVisible();
  });

  test("names each way of an order as the board's Sort button does", async () => {
    const data = newProject();
    threeTasks(data);
    withList(data, "Ways");
    const { sent } = await draw(data);
    const lens = () => sent("PUT", LENS);
    const chip = byTestId("sort-chip");

    await press(lens, "Priority");
    await expect
      .element(listHead("Priority"))
      .toHaveAccessibleName("Priority, option order. Again for reverse order.");
    await says(chip, "Sorted by Priority, option order");

    /* A list orders by its headings, so the chip is a label: nothing in it
       but the ✕ is pressed, and its edge does not answer the pointer. */
    expect(chip.element().querySelectorAll("button")).toHaveLength(1);
    await gone(byTestId("sort-chip-open"));
    const edge = () => getComputedStyle(chip.element()).borderColor;
    const resting = edge();
    await chip.hover();
    await new Promise((r) => setTimeout(r, 250));
    expect(edge()).toBe(resting);

    await press(lens, "Title");
    await expect.element(listHead("Title")).toHaveAccessibleName("Title, A→Z. Again for Z→A.");
    await says(chip, "Sorted by Title, A→Z");

    await press(lens, "Title");
    await expect
      .element(listHead("Title"))
      .toHaveAccessibleName("Title, Z→A. Again for the board's own order.");
    await says(chip, "Sorted by Title, Z→A");
  });

  test("cannot be dragged while it is holding an order", async () => {
    const data = newProject();
    threeTasks(data);
    withList(data, "Frozen");
    const { sent } = await draw(data);
    const lens = () => sent("PUT", LENS);

    await press(lens, "Title");
    const before = listOrder();

    // A drag would write a rank into a list that is not showing ranks, so the
    // rows are held still. Space does not lift one either.
    html(listRow(before[2])).focus();
    await userEvent.keyboard(" ");
    await pause(250);
    await gone(byTestId("list-row-overlay"));
    expect(listOrder()).toEqual(before);

    // And with the order given back, it lifts again.
    await byTestId("sort-clear").click();
    await wrote(lens, 2);
    html(listRow("First thing")).focus();
    await userEvent.keyboard(" ");
    await expect.element(byTestId("list-row-overlay")).toBeVisible();
    await userEvent.keyboard("{Escape}");
    expect(sent("POST", MOVE)).toEqual([]);
  });

  test("the order belongs to the view, not to the board underneath", async () => {
    const data = newProject();
    threeTasks(data);
    withList(data, "Mine");
    const { sent } = await draw(data);

    await press(() => sent("PUT", LENS), "Title");
    await expect.poll(listOrder).toEqual(["First thing", "Second thing", "Third thing"].sort());

    // A sort writes nothing. The rank underneath is untouched, so the board
    // shows exactly what it showed before.
    await byTestId("view-pill").filter({ hasText: "Board" }).first().click();
    await expect
      .poll(() => texts(column("Todo").getByTestId("card-title")))
      .toEqual(["First thing", "Second thing"]);
    expect(sent("POST", MOVE)).toEqual([]);
  });

  test("a column's edge drags it wider, and the columns to its right give way", async () => {
    const data = newProject();
    threeTasks(data);
    withList(data, "Wide");
    const { sent } = await draw(data);
    const lens = () => sent("PUT", LENS);
    const priority = propertyOf(data, "Priority").id;
    const grid = () => html(byTestId("list-view").getByTestId("list-head")).parentElement!;
    const slots = () => byTestId("list-head-slot").elements() as HTMLElement[];

    const before = widthOf(headSlot("Priority"));
    const was = slots().map((slot) => slot.getBoundingClientRect().width);
    const from = middle(edgeOf("Priority"));
    await commands.drag(from, { x: from.x + 600, y: from.y });

    // One write, when it is let go, to my lens and nowhere else: every column
    // as its share of the list, because the others gave Priority their room.
    await wrote(lens, 1);
    const saved = (lens()[0].body as { widths: Record<string, number> }).widths;
    expect(saved[priority]).toBeGreaterThan(0);
    expect(saved[priority]).toBeLessThanOrEqual(1);
    expect(Object.keys(saved)).toContain("_title");
    expect(lens()[0].body).toMatchObject({ filters: { rules: [] }, sort: null });
    await expect.poll(() => widthOf(headSlot("Priority"))).toBeGreaterThan(before + 100);

    // The table still fits the window, and the columns that gave way stopped
    // at their floor: none went under 72 px, or under what it was if it was
    // already narrower.
    expect(grid().scrollWidth).toBeLessThanOrEqual(grid().clientWidth + 1);
    slots().forEach((slot, i) => {
      expect(slot.getBoundingClientRect().width).toBeGreaterThanOrEqual(Math.min(72, was[i]) - 1);
    });
    // The press on the edge was not a press of the heading.
    await expect.element(listHead("Priority")).toHaveAccessibleName("Order by Priority");

    // Let go, a hover over the edge moves nothing and writes nothing.
    const now = widthOf(headSlot("Priority"));
    const edge = middle(edgeOf("Priority"));
    await commands.glide({ x: edge.x - 40, y: edge.y }, { x: edge.x + 60, y: edge.y });
    await pause(100);
    expect(widthOf(headSlot("Priority"))).toBe(now);
    expect(lens()).toHaveLength(1);
  });

  test("a list wider than its window keeps the widths it was let go at", async () => {
    await page.viewport(900, 900);
    const data = newProject();
    threeTasks(data);
    withList(data, "Narrow");
    const { sent } = await draw(data);
    const widths = () =>
      (byTestId("list-head-slot").elements() as HTMLElement[]).map((slot) =>
        Math.round(slot.getBoundingClientRect().width),
      );

    const from = middle(edgeOf("Priority"));
    await commands.hold(from, { x: from.x + 120, y: from.y });
    const held = widths();
    await commands.letGo();
    await wrote(() => sent("PUT", LENS), 1);
    await pause(100);

    // The drop draws the shares it wrote, and they are the widths in hand.
    widths().forEach((width, i) => expect(Math.abs(width - held[i])).toBeLessThanOrEqual(1));
  });

  test("a press on an edge that goes nowhere writes nothing", async () => {
    const data = newProject();
    threeTasks(data);
    withList(data, "Still");
    const { sent } = await draw(data);
    await edgeOf("Priority").click();
    await pause(150);
    expect(sent("PUT", LENS)).toEqual([]);
  });

  test("an edge says the share of the list its column takes", async () => {
    const data = newProject();
    threeTasks(data);
    withList(data, "Shares");
    const priority = propertyOf(data, "Priority").id;
    data.views.find((v) => v.id === LIST_ID)!.lensWidths = { [priority]: 0.3 };
    await draw(data);

    const edge = edgeOf("Priority");
    await expect.element(edge).toHaveAttribute("aria-valuenow", "30");
    await expect.element(edge).toHaveAttribute("aria-valuemin", "0");
    await expect.element(edge).toHaveAttribute("aria-valuemax", "100");
    // A column nobody sized is measured.
    await expect
      .poll(() => Number(html(edgeOf("Status")).getAttribute("aria-valuenow")))
      .toBeGreaterThan(0);
  });

  test("twice on an edge, or Delete, gives the column its own width back", async () => {
    const data = newProject();
    threeTasks(data);
    withList(data, "Back");
    const priority = propertyOf(data, "Priority").id;
    data.views.find((v) => v.id === LIST_ID)!.lensWidths = { [priority]: 0.3, _title: 0.2 };
    const { sent } = await draw(data);
    const lens = () => sent("PUT", LENS);

    await expect.poll(() => widthOf(headSlot("Priority"))).toBeGreaterThan(300);
    await edgeOf("Priority").dblClick();
    await wrote(lens, 1);
    expect(lens()[0].body).toMatchObject({ widths: { _title: 0.2 } });
    expect((lens()[0].body as { widths: object }).widths).not.toHaveProperty(priority);
    await expect.poll(() => widthOf(headSlot("Priority"))).toBeLessThan(200);

    // The keyboard does what the mouse does.
    html(edgeOf("Priority")).focus();
    await userEvent.keyboard("{ArrowRight}");
    await wrote(lens, 2);
    expect((lens()[1].body as { widths: Record<string, number> }).widths[priority]).toBeGreaterThan(
      0,
    );
    await userEvent.keyboard("{Delete}");
    await wrote(lens, 3);
    expect((lens()[2].body as { widths: object }).widths).not.toHaveProperty(priority);
  });

  test("a sort keeps the widths, and the widths keep the sort", async () => {
    const data = newProject();
    threeTasks(data);
    withList(data, "Both");
    data.views.find((v) => v.id === LIST_ID)!.lensWidths = { _title: 0.3 };
    const { sent } = await draw(data);
    const lens = () => sent("PUT", LENS);
    const gridWidth = () =>
      html(byTestId("list-view").getByTestId("list-head")).parentElement!.parentElement!
        .clientWidth;

    await expect
      .poll(() => Math.abs(widthOf(headSlot("Title")) - gridWidth() * 0.3))
      .toBeLessThan(2);
    await press(lens, "Title");
    expect(lens()[0].body).toMatchObject({
      sort: { columnId: "_title" },
      widths: { _title: 0.3 },
    });
  });

  test("a heading dragged onto another moves the property everywhere", async () => {
    const data = newProject();
    threeTasks(data);
    withList(data, "Moved");
    const { sent } = await draw(data);

    const names = headOrder().filter((n) =>
      data.properties.some((p) => p.name.toUpperCase() === n.toUpperCase()),
    );
    const [first, second] = names;
    const one = data.properties.find((p) => p.name.toUpperCase() === first.toUpperCase())!;
    const two = data.properties.find((p) => p.name.toUpperCase() === second.toUpperCase())!;

    await commands.drag(middle(listHead(one.name)), middle(listHead(two.name)));

    // It names what it landed on, as Settings does, and writes no order of mine.
    await wrote(() => sent("POST", ROW_ORDER), 1);
    expect(sent("POST", ROW_ORDER)[0].body).toEqual({ id: one.id, afterId: two.id });
    expect(sent("PUT", LENS)).toEqual([]);
    await expect.poll(() => headOrder().indexOf(first) > headOrder().indexOf(second)).toBe(true);
  });

  test("keeps the key and the title where they are", async () => {
    const data = newProject();
    threeTasks(data);
    withList(data, "Held");
    const { sent } = await draw(data);
    const props = headOrder().filter((n) =>
      data.properties.some((p) => p.name.toUpperCase() === n.toUpperCase()),
    );

    await commands.drag(middle(listHead("Title")), middle(listHead(props[0])));
    await pause(200);
    expect(sent("POST", ROW_ORDER)).toEqual([]);
    expect(
      headOrder()
        .slice(0, 2)
        .map((n) => n.toUpperCase()),
    ).toEqual(["TASK ID", "TITLE"]);
  });

  test("opens a task beside it, and the panel wears the row's colour", async () => {
    const data = newProject();
    withTask(data, "Open me", { Status: "Todo" });
    withList(data, "Panel");
    await draw(data);

    await listRow("Open me").click();
    await expect.element(byTestId("task-title")).toHaveTextContent("Open me");
    // The list is still there beside it, not replaced by the panel.
    await expect.element(byTestId("list-view")).toBeVisible();
    await expect.element(listRow("Open me")).toBeVisible();
  });
});

/*
 * A list is one column of rows already, so a phone changes nothing about it:
 * no strip, and a row keeps the columns the card view gives it. What is
 * measured here is that it still fits, and that the way in still works.
 */
describe("A list on a phone", () => {
  test("fits the screen, keeps its columns, and still adds a task", async () => {
    await page.viewport(390, 780);
    const data = newProject();
    withTask(data, "First thing", { Status: "Todo" });
    withList(data, "Rows");
    await draw(data);

    await expect.element(listRow("First thing")).toBeVisible();
    /* The strip of column pills belongs to a board: a list has one column. */
    await gone(byTestId("column-pill"));
    expect(overflow()).toBe(0);

    await byTestId("list-add").click();
    await page.getByPlaceholder("What needs doing?").fill("Second thing");
    await userEvent.keyboard("{Enter}");
    await expect.element(listRow("Second thing")).toBeVisible();
    await page.getByRole("button", { name: "Close task" }).click();
    await expect.poll(listOrder).toEqual(["First thing", "Second thing"]);
    expect(overflow()).toBe(0);
  });
});

describe("A list of parts under their parents", () => {
  /** Two parents, one with two parts and one with one, and a loose task. */
  function epics(data: BoardData) {
    const epic = withTask(data, "Import from GitHub", { Status: "Todo" });
    const a = withTask(data, "Read sub-issues", { Status: "Done" });
    const b = withTask(data, "Bring Priority across", { Status: "Todo" });
    const other = withTask(data, "Board on a phone", { Status: "Todo" });
    const c = withTask(data, "Swipe a column", { Status: "Todo" });
    withTask(data, "Dark scrollbars", { Status: "Todo" });
    a.parentId = epic.id;
    b.parentId = epic.id;
    c.parentId = other.id;
    epic.parts = { done: 1, total: 2 };
    other.parts = { done: 0, total: 1 };
    withList(data, "Epics");
    data.views.find((v) => v.id === LIST_ID)!.nested = true;
    return { epic, a, b, other, c };
  }

  const toggle = (key: string) =>
    page.getByRole("button", { name: new RegExp(`(Show|Fold) the parts of ${key}$`) });

  afterEach(() => {
    window.localStorage.clear();
  });

  /* The Columns drawer is a lazy chunk, and only the last test here opens
     it. Its first fetch is a cold one, which under the full suite's load ate
     the whole of that test's time before the switch was drawn. The hook
     waits for the chunk on a clock of its own. */
  beforeAll(() => loadColumnsPanel());

  test("a row holds no button inside a button, and a reader reaches what it holds", async () => {
    const data = newProject();
    const { epic } = epics(data);
    await draw(data);
    await expect.element(listRow("Import from GitHub")).toBeVisible();

    for (const row of byTestId("list-row").elements()) {
      expect(row.getAttribute("role")).toBe("group");
      expect(controlsInsideButtons(row)).toEqual([]);
    }
    const parent = listRow("Import from GitHub");
    await expect.element(parent).toHaveAccessibleName(`${epic.key} Import from GitHub`);
    await expect.element(parent.getByRole("button", { name: "Import from GitHub" })).toBeVisible();
    await expect
      .element(parent.getByRole("button", { name: `Select ${epic.key}` }))
      .toBeInTheDocument();

    // The chevron is reached and pressed by its role, and opens the parts.
    await parent.getByRole("button", { name: `Show the parts of ${epic.key}` }).click();
    await expect.element(listRow("Read sub-issues")).toBeVisible();
    await gone(byTestId("task-panel"));

    // The title is the button that opens the task.
    await listRow("Dark scrollbars").getByRole("button", { name: "Dark scrollbars" }).click();
    await expect.element(byTestId("task-panel")).toBeVisible();
  });

  test("a flat list's row names its parent by a button a reader can press", async () => {
    const data = newProject();
    const { epic } = epics(data);
    data.views.find((v) => v.id === LIST_ID)!.nested = false;
    await draw(data);

    const part = listRow("Read sub-issues");
    await expect.element(part).toBeVisible();
    expect(controlsInsideButtons(part.element())).toEqual([]);
    await part
      .getByRole("button", { name: `Open the parent, ${epic.key} Import from GitHub` })
      .click();
    await expect.element(byTestId("task-title")).toHaveTextContent("Import from GitHub");
  });

  test("starts folded, and the chevron opens a parent and folds it again", async () => {
    const data = newProject();
    const { epic } = epics(data);
    await draw(data);

    await expect
      .poll(listOrder)
      .toEqual(["Import from GitHub", "Board on a phone", "Dark scrollbars"]);
    const chevron = toggle(epic.key);
    await expect.element(chevron).toHaveAttribute("aria-expanded", "false");
    await expect.element(chevron).toHaveAccessibleName(`Show the parts of ${epic.key}`);
    // A loose task has no chevron, and the rows say how deep they sit.
    expect(listRow("Dark scrollbars").getByTestId("list-tree-toggle").elements()).toHaveLength(0);
    await expect
      .element(listRow("Dark scrollbars"))
      .not.toHaveAccessibleName(/a part of the task above$/);

    await chevron.click();
    await expect
      .poll(listOrder)
      .toEqual([
        "Import from GitHub",
        "Read sub-issues",
        "Bring Priority across",
        "Board on a phone",
        "Dark scrollbars",
      ]);
    await expect.element(chevron).toHaveAttribute("aria-expanded", "true");
    await expect.element(chevron).toHaveAccessibleName(`Fold the parts of ${epic.key}`);
    await expect
      .element(listRow("Read sub-issues"))
      .toHaveAccessibleName(/a part of the task above$/);
    // The chevron opens the parts and not the task.
    await gone(byTestId("task-panel"));
    // What is open is this browser's, for this view.
    expect(window.localStorage.getItem(`ushabti:open-parts:${LIST_ID}`)).toBe(
      JSON.stringify([epic.id]),
    );

    await chevron.click();
    await expect.poll(listOrder).toHaveLength(3);
  });

  test("Right and Left open, fold and move", async () => {
    const data = newProject();
    epics(data);
    await draw(data);

    html(listRow("Import from GitHub")).focus();
    await userEvent.keyboard("{ArrowRight}");
    await expect.element(listRow("Read sub-issues")).toBeVisible();
    await expect.element(listRow("Import from GitHub")).toHaveFocus();

    await userEvent.keyboard("{ArrowRight}");
    await expect.element(listRow("Read sub-issues")).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(listRow("Bring Priority across")).toHaveFocus();

    await userEvent.keyboard("{ArrowLeft}");
    await expect.element(listRow("Import from GitHub")).toHaveFocus();
    await userEvent.keyboard("{ArrowLeft}");
    await gone(listRow("Read sub-issues"));
    await expect.element(listRow("Import from GitHub")).toHaveFocus();

    // The cursor walks the rows on screen: down from a folded parent is the next parent.
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(listRow("Board on a phone")).toHaveFocus();
  });

  test("the filter picks the top rows, and an open parent shows all its parts", async () => {
    const data = newProject();
    const { epic } = epics(data);
    window.localStorage.setItem(`ushabti:open-parts:${LIST_ID}`, JSON.stringify([epic.id]));
    const list = data.views.find((v) => v.id === LIST_ID)!;
    list.filters = {
      rules: [
        {
          propertyId: propertyOf(data, "Status").id,
          op: "is",
          values: [optionOf(data, "Status", "Done")],
        },
      ],
    };
    await draw(data);

    // Only a part passes, and its parent does not: it is a top row of its own.
    await expect.poll(listOrder).toEqual(["Read sub-issues"]);
    await expect
      .element(listRow("Read sub-issues"))
      .not.toHaveAccessibleName(/a part of the task above$/);
  });

  test("a part that the filter hides is picked under its open parent, and a fold lets it go", async () => {
    const data = newProject();
    const { epic, a, b } = epics(data);
    data.views.find((v) => v.id === LIST_ID)!.filters = {
      rules: [
        {
          propertyId: propertyOf(data, "Status").id,
          op: "is",
          values: [optionOf(data, "Status", "Todo")],
        },
      ],
    };
    await draw(data);
    await toggle(epic.key).click();

    // Read sub-issues is Done, so only its open parent draws it.
    await expect.element(listRow("Read sub-issues")).toBeVisible();
    html(listRow("Read sub-issues")).focus();
    await userEvent.keyboard("x");
    await expect.element(byTestId("pick-count")).toHaveTextContent("1 selected");

    // The box picks a part as well, and Shift takes the run between them.
    await listRow("Bring Priority across")
      .getByRole("button", { name: `Select ${b.key}` })
      .click();
    await expect.element(byTestId("pick-count")).toHaveTextContent("2 selected");
    await listRow("Read sub-issues")
      .getByRole("button", { name: `Select ${a.key}` })
      .click();
    await expect.element(byTestId("pick-count")).toHaveTextContent("1 selected");
    await userEvent.keyboard("{Shift>}");
    await listRow("Read sub-issues")
      .getByRole("button", { name: `Select ${a.key}` })
      .click();
    await userEvent.keyboard("{/Shift}");
    await expect.element(byTestId("pick-count")).toHaveTextContent("2 selected");

    // Folding the parent lets go of both, and opening it again picks nothing.
    await toggle(epic.key).click();
    await gone(byTestId("pick-bar"));
    await toggle(epic.key).click();
    await expect.element(listRow("Read sub-issues")).toBeVisible();
    await gone(byTestId("pick-bar"));
  });

  test("a sorted tree holds still: no drag, and Space lifts nothing", async () => {
    const data = newProject();
    epics(data);
    const { sent } = await draw(data);
    await press(() => sent("PUT", LENS), "Title");
    const before = listOrder();

    html(listRow("Board on a phone")).focus();
    await userEvent.keyboard(" ");
    await pause(250);
    await gone(byTestId("list-row-overlay"));
    expect(listOrder()).toEqual(before);
    expect(sent("POST", MOVE)).toEqual([]);
  });

  /** Lifts a row with Space, presses `keys`, and lets it go with Space. */
  async function carry(title: string, keys: string) {
    html(listRow(title)).focus();
    await userEvent.keyboard(" ");
    await expect.element(byTestId("list-row-overlay").first()).toBeVisible();
    await pause(150);
    for (const key of keys.split(" ")) {
      await userEvent.keyboard(key);
      await pause(80);
    }
    await userEvent.keyboard(" ");
  }

  test("a top row moves among the top rows and takes its open parts with it", async () => {
    const data = newProject();
    const { epic, other } = epics(data);
    const { sent } = await draw(data);
    await toggle(epic.key).click();
    await expect.poll(listOrder).toHaveLength(5);

    html(listRow("Import from GitHub")).focus();
    await userEvent.keyboard(" ");
    // The lifted copy carries the parent and both of its parts.
    await expect.poll(() => byTestId("list-row-overlay").elements().length).toBe(3);
    await gone(listRow("Read sub-issues"));
    await pause(150);
    await userEvent.keyboard("{ArrowDown}");
    await pause(80);
    await userEvent.keyboard(" ");

    await wrote(() => sent("POST", MOVE), 1);
    expect(sent("POST", MOVE)[0].path).toBe(`/api/tasks/${epic.id}/move`);
    expect(sent("POST", MOVE)[0].body).toMatchObject({ afterId: other.id });
    await expect
      .poll(listOrder)
      .toEqual([
        "Board on a phone",
        "Import from GitHub",
        "Read sub-issues",
        "Bring Priority across",
        "Dark scrollbars",
      ]);
  });

  test("a part moves among its siblings and nowhere else", async () => {
    const data = newProject();
    const { epic, other, a, b } = epics(data);
    const { sent } = await draw(data);
    await toggle(epic.key).click();
    await toggle(other.key).click();
    await expect.poll(listOrder).toHaveLength(6);
    await expect
      .element(listRow("Read sub-issues"))
      .toHaveAttribute("title", expect.stringContaining("Part of…"));

    // Dropped on the part of another parent, it lands on its own siblings:
    // the last part is itself, so nothing is written.
    await commands.drag(
      middle(listRow("Bring Priority across")),
      middle(listRow("Swipe a column")),
    );
    await pause(250);
    expect(sent("POST", MOVE)).toEqual([]);
    expect(listOrder()).toEqual([
      "Import from GitHub",
      "Read sub-issues",
      "Bring Priority across",
      "Board on a phone",
      "Swipe a column",
      "Dark scrollbars",
    ]);

    // The arrows step only among siblings: three downs from the first part
    // still end after the second, never among the top rows.
    await carry("Read sub-issues", "{ArrowDown} {ArrowDown} {ArrowDown}");
    await wrote(() => sent("POST", MOVE), 1);
    expect(sent("POST", MOVE)[0].path).toBe(`/api/tasks/${a.id}/move`);
    expect(sent("POST", MOVE)[0].body).toMatchObject({ afterId: b.id });
    await expect
      .poll(listOrder)
      .toEqual([
        "Import from GitHub",
        "Bring Priority across",
        "Read sub-issues",
        "Board on a phone",
        "Swipe a column",
        "Dark scrollbars",
      ]);

    // Dropped among the top rows, a part still lands among its siblings.
    await commands.drag(
      middle(listRow("Bring Priority across")),
      middle(listRow("Dark scrollbars")),
    );
    await wrote(() => sent("POST", MOVE), 2);
    expect(sent("POST", MOVE)[1].body).toMatchObject({ afterId: a.id });
    await expect
      .element(listRow("Bring Priority across"))
      .toHaveAccessibleName(/a part of the task above$/);
    // No drag changes a parent.
    expect(sent("PUT", /\/parent$/)).toEqual([]);
  });

  /* dnd-kit swallows every click for 50 ms after a drop, on the document
     each test of this file shares. A drag that returned inside that time
     handed the trap to whatever pressed next, often the next test's first
     press. The press here comes at once, from the page, so it lands inside
     the trap unless the drag waited it out. */
  test("a press right after a drop reaches its button", async () => {
    const data = newProject();
    epics(data);
    await draw(data);
    await expect.element(listRow("Import from GitHub")).toBeVisible();
    await commands.drag(middle(listRow("Import from GitHub")), middle(listRow("Dark scrollbars")));
    html(byTestId("card-button")).click();
    await expect.element(byTestId("card-button")).toHaveAttribute("aria-expanded", "true");
  });

  test("the switch in Columns turns it off, and the list is flat again", async () => {
    const data = newProject();
    epics(data);
    const { sent } = await draw(data);

    await byTestId("card-button").click();
    const switched = page.getByRole("switch", { name: "Parts under their parent" });
    await expect.element(switched).toBeChecked();
    await switched.click();
    await wrote(() => sent("PATCH", VIEW), 1);
    expect(sent("PATCH", VIEW)[0].body).toEqual({ nested: false });
    await expect.poll(listOrder).toHaveLength(6);
    expect(byTestId("list-tree-toggle").elements()).toHaveLength(0);
    await expect
      .element(listRow("Dark scrollbars"))
      .not.toHaveAccessibleName(/a part of the task above$/);
  });
});
