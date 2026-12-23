import { afterEach, describe, expect, test, vi } from "vitest";
import { commands, page, userEvent, type Locator } from "vitest/browser";
import { BoardShell } from "@/components/board/BoardApp";
import type { BoardData } from "@/lib/types";
import {
  newProject,
  optionOf,
  propertyOf,
  renderWithBoard,
  withPhases,
  withTask,
  type Answer,
  type Sent,
} from "@/test/board";
import { serving as servingPanel } from "@/test/panel";
import { CardEditor } from "./CardViewPanel";
import { PropertiesPanel } from "./PropertiesPanel";
import { OPTION_ICONS } from "@/lib/option-icons";
import { ViewsPanel } from "./ViewsPanel";

/*
 * The Properties page, and the board that draws what it says. Each test here
 * was a test of `e2e/properties.spec.ts`, and its name is the name it had
 * there. A test that reloaded only to find what was saved is two halves: this
 * file says what was sent, and `properties-route.test.ts` says what was kept.
 * The two @smoke tests, making a property and grouping a board by it, and
 * renaming an option, stayed end to end.
 */

const PROPERTY = /^\/api\/properties\/[0-9a-f-]+$/;
const ROW_ORDER = /^\/api\/projects\/[0-9a-f-]+\/row-order$/;
const OPTION = /^\/api\/options\/[0-9a-f-]+$/;
const PROJECT_CARD = /^\/api\/projects\/[0-9a-f-]+\/card-view$/;

const byTestId = (id: string) => page.getByTestId(id);
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/* A keyboard drag waits for the lift and for the move, not for a fixed time
   alone: a slow runner took longer than 120 ms to lift (CI, 2026-10-09). The
   short pause is the frame in which dnd-kit measures the rows after the lift,
   which nothing on the page says. */
async function keyboardDrag(grip: Locator, arrow: string) {
  await userEvent.keyboard(" ");
  await expect.element(grip).toHaveAttribute("aria-pressed", "true");
  await pause(50);
  const before = (grip.element() as HTMLElement).getBoundingClientRect();
  await userEvent.keyboard(arrow);
  await expect
    .poll(() => {
      const now = (grip.element() as HTMLElement).getBoundingClientRect();
      return Math.abs(now.x - before.x) + Math.abs(now.y - before.y);
    })
    .toBeGreaterThan(8);
  await userEvent.keyboard(" ");
}
const box = (locator: Locator) => locator.element().getBoundingClientRect();

/** The box of one property on the page. */
const propertyBox = (name: string) =>
  byTestId("property-box").filter({ has: page.getByLabelText(`Name of the ${name} property`) });

const card = (title: string) =>
  byTestId("board-canvas").getByTestId("card").filter({ hasText: title });

async function gone(locator: Locator) {
  await expect.element(locator).not.toBeInTheDocument();
}

async function wrote(sent: () => Sent[], count: number) {
  await expect.poll(() => sent().length).toBe(count);
}

/** The words of every property name box, top to bottom. */
const propertyOrder = () =>
  (page.getByLabelText(/ property$/).elements() as HTMLInputElement[]).map((b) => b.value);

/** The words of every option name box of one property, in the order the chips sit. */
const optionOrder = (property: Locator) =>
  Array.from(
    property
      .element()
      .querySelectorAll<HTMLInputElement>('input[aria-label^="Name of the option "]'),
  ).map((b) => b.value);

/** The names of the board's columns, left to right. */
const columnNames = () =>
  byTestId("column-name")
    .elements()
    .map((el) => el.textContent?.trim().toUpperCase() ?? "");

/** The titles of one column's cards, top to bottom. */
const columnOrder = (name: string) =>
  byTestId("column")
    .filter({
      has: byTestId("column-name").filter({ hasText: new RegExp(`^${name}$`, "i") }),
    })
    .getByTestId("card-title")
    .elements()
    .map((el) => el.textContent?.trim() ?? "");

const choose = async (select: Locator, label: string) => {
  const list = select.element().getAttribute("aria-controls");
  await select.click();
  await page
    .elementLocator(document.getElementById(list!)!)
    .getByRole("option", { name: label, exact: true })
    .click();
};

/** How far the nearest words in the box sit from its left and right edge. */
function edgeRoom(root: Element): number {
  const edge = root.getBoundingClientRect();
  let left = Infinity;
  let right = Infinity;
  for (const el of root.querySelectorAll("*")) {
    const r = el.getBoundingClientRect();
    if (r.width <= 1 || r.height <= 1) continue;
    const words = [...el.childNodes].some(
      (n) => n.nodeType === Node.TEXT_NODE && n.textContent!.trim() !== "",
    );
    if (el.children.length > 0 && !words) continue;
    left = Math.min(left, r.left - edge.left);
    right = Math.min(right, edge.right - r.right);
  }
  if (left === Infinity) throw new Error("The card draws nothing");
  return Math.min(left, right);
}

/** The settings page above the board, both drawing from the one store. */
/* A moved option is read back with the board right after the move. A server
   that answered with the old order would put it back, and under load that read
   lands before the test looks (CI, 2026-10-09). So the move is kept here, as
   the route keeps it. */
function keepsOptionMoves(data: BoardData): Answer {
  return ({ method, path, body }) => {
    const { afterId } = (body ?? {}) as { afterId?: string | null };
    if (method !== "PATCH" || !OPTION.test(path) || afterId === undefined) return undefined;
    const id = path.split("/").pop();
    data.properties = data.properties.map((p) => {
      const moved = p.options.find((o) => o.id === id);
      if (!moved) return p;
      const rest = p.options.filter((o) => o !== moved);
      rest.splice(afterId === null ? 0 : rest.findIndex((o) => o.id === afterId) + 1, 0, moved);
      return { ...p, options: rest };
    });
    return undefined;
  };
}

async function draw(data: BoardData, settings = <PropertiesPanel />, answer?: Answer) {
  return renderWithBoard(
    <>
      {settings}
      <BoardShell initialTask={null} />
    </>,
    data,
    answer,
  );
}

describe("Custom properties", () => {
  // A phone test must not leave the next one at phone width.
  afterEach(() => page.viewport(1440, 900));

  for (const [width, height] of [
    [1440, 900],
    [390, 844],
  ] as const) {
    test(`a property row keeps its tools together and off the card edge at ${width} px`, async () => {
      await page.viewport(width, height);
      await renderWithBoard(<PropertiesPanel />, newProject());
      const status = propertyBox("Status");
      const tools = status.getByTestId("property-tools");
      /* No switch for dates: the releases and sprints tiles say that now. */
      await gone(tools.getByLabelText("Options carry dates"));
      /* Show only when sits with the words of the head, away from the ✕. */
      const when = status.getByRole("button", { name: "Show only when…" });
      expect(tools.getByRole("button", { name: "Show only when…" }).elements()).toHaveLength(0);
      await expect.element(when).toBeVisible();
      await expect
        .element(tools.getByRole("button", { name: "Delete the property Status" }))
        .toBeVisible();

      await expect.poll(() => edgeRoom(status.element())).toBeGreaterThanOrEqual(12);

      /* Shown when is a button: it has a box, and a ring when the keys reach it. */
      expect(box(when).height).toBeGreaterThanOrEqual(24);
      (when.element() as HTMLElement).focus();
      await userEvent.tab({ shift: true });
      await userEvent.tab();
      await expect.element(when).toHaveFocus();
      expect(getComputedStyle(when.element()).outlineStyle).toBe("solid");

      /* The option ✕ is big enough to see, in the icon colour. */
      const remove = status.getByRole("button", { name: "Delete the option Backlog" });
      expect(box(remove).width).toBeGreaterThanOrEqual(18);
      const probe = document.createElement("span");
      document.body.append(probe);
      probe.style.color = "var(--icon)";
      const icon = getComputedStyle(probe).color;
      probe.style.color = "var(--danger-text)";
      const danger = getComputedStyle(probe).color;
      probe.remove();
      expect(getComputedStyle(remove.element()).color).toBe(icon);
      expect(parseFloat(getComputedStyle(remove.element()).fontSize)).toBeGreaterThanOrEqual(12);
      await remove.hover();
      await expect.poll(() => getComputedStyle(remove.element()).color).toBe(danger);
    });
  }

  test("a member's row on a phone draws no empty tools line", async () => {
    await page.viewport(390, 844);
    const data = newProject();
    data.project.role = "member";
    await renderWithBoard(<PropertiesPanel />, data);
    const assignee = propertyBox("Assignee");
    await expect.element(assignee).toBeVisible();
    /* Under the tags sits only the head's own 11 px, and no gap for a line
       that holds nothing. */
    const tools = assignee.getByTestId("property-tools").element();
    const head = tools.parentElement!;
    const tags = tools.previousElementSibling!;
    const under = head.getBoundingClientRect().bottom - tags.getBoundingClientRect().bottom;
    expect(under).toBeLessThanOrEqual(12);
  });

  test("hide a property and it leaves the card", async () => {
    const data = newProject();
    withTask(data, "Hidden props", { Status: "Todo", Priority: "Urgent" });
    const { sent } = await draw(data, <CardEditor />);

    const chip = card("Hidden props").getByRole("img", { name: "Priority · Urgent" });
    await expect.element(chip).toBeVisible();

    await page.getByRole("button", { name: "Priority, header left" }).click();
    await page.getByRole("button", { name: "Take off the card" }).click();
    await wrote(() => sent("PATCH", PROJECT_CARD), 1);
    const priority = propertyOf(data, "Priority");
    expect(
      (
        sent("PATCH", PROJECT_CARD)[0].body as {
          cardView: { rows: Record<string, { place: string }> };
        }
      ).cardView.rows[priority.id].place,
    ).toBe("off");
    await gone(chip);
  });

  test("delete a property and its values disappear", async () => {
    const data = newProject();
    withTask(data, "Estimate goes away", { Status: "Todo", Estimate: "XL" });
    const estimate = propertyOf(data, "Estimate");
    // The server's board, which loses the property when the delete lands.
    const server = structuredClone(data);
    const answer: Answer = ({ method, path }) => {
      if (method === "GET" && path === `/api/properties/${estimate.id}/count`) {
        return { body: { values: 1 } };
      }
      if (method === "DELETE" && path === `/api/properties/${estimate.id}`) {
        server.properties = server.properties.filter((p) => p.id !== estimate.id);
        for (const t of server.tasks) delete t.values[estimate.id];
        return { body: { ok: true } };
      }
      if (method === "GET" && path.endsWith("/board")) return { body: server };
    };
    const { sent } = await draw(data, <PropertiesPanel />, answer);
    await expect.poll(() => card("Estimate goes away").element().textContent).toContain("XL");

    // It asks first, and it says what goes with it.
    await page.getByRole("button", { name: "Delete the property Estimate" }).click();
    await expect.element(page.getByText(/Delete Estimate\? .* go with it\./)).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect.element(page.getByLabelText("Name of the Estimate property")).toBeVisible();
    expect(sent("DELETE")).toEqual([]);

    await page.getByRole("button", { name: "Delete the property Estimate" }).click();
    await page.getByRole("button", { name: /^Yes, delete/ }).click();
    await wrote(() => sent("DELETE", PROPERTY), 1);
    await gone(page.getByLabelText("Name of the Estimate property"));
    await expect.poll(() => card("Estimate goes away").element().textContent).not.toContain("XL");
  });

  test("a property is dragged into its place, and stays there", async () => {
    const data = newProject();
    const { sent } = await renderWithBoard(<PropertiesPanel />, data);
    expect(propertyOrder().slice(0, 2)).toEqual(["Status", "Priority"]);

    const from = box(page.getByRole("button", { name: "Move Priority" }));
    const to = box(page.getByLabelText("Name of the Status property"));
    await commands.drag(
      { x: from.x + from.width / 2, y: from.y + from.height / 2 },
      { x: to.x + to.width / 2, y: to.y + to.height / 2 },
    );
    await wrote(() => sent("POST", ROW_ORDER), 1);
    expect(propertyOrder().slice(0, 2)).toEqual(["Priority", "Status"]);
    // Dropped on the first property, it lands after the parts that stand before it.
    expect(sent("POST", ROW_ORDER)[0].body).toEqual({
      id: propertyOf(data, "Priority").id,
      afterId: "_parent",
    });
  });

  test("the keyboard moves a property as well as the pointer", async () => {
    const data = newProject();
    const { sent } = await renderWithBoard(<PropertiesPanel />, data);
    const grip = page.getByRole("button", { name: "Move Status" });
    (grip.element() as HTMLElement).focus();

    // Space lifts the row, the arrows move it, Space puts it down.
    await keyboardDrag(grip, "{ArrowDown}");

    await expect.poll(() => propertyOrder().slice(0, 2)).toEqual(["Priority", "Status"]);
    await wrote(() => sent("POST", ROW_ORDER), 1);
    expect(sent("POST", ROW_ORDER)[0].body).toEqual({
      id: propertyOf(data, "Status").id,
      afterId: propertyOf(data, "Priority").id,
    });
  });

  test("an option is dragged into its place, and the sort follows it", async () => {
    const data = newProject();
    withTask(data, "Aardvark", { Status: "Todo", Priority: "Low" });
    withTask(data, "Beetle", { Status: "Todo", Priority: "Urgent" });
    const priority = propertyOf(data, "Priority");
    data.views[0].sort = { columnId: priority.id, direction: "asc" };
    const { sent } = await draw(data, undefined, keepsOptionMoves(data));
    await expect.poll(() => columnOrder("Todo")).toEqual(["Beetle", "Aardvark"]);

    const prop = propertyBox("Priority");
    expect(optionOrder(prop)).toEqual(["Urgent", "High", "Medium", "Low"]);

    const from = box(prop.getByRole("button", { name: "Move the option Low" }));
    const low = box(prop.getByLabelText("Name of the option Low"));
    const to = box(prop.getByLabelText("Name of the option Urgent"));
    /* The grip sits beside the chip, so the drop is aimed by the chip's name:
       Low's name lands where Urgent's is. */
    const grab = { x: from.x + from.width / 2, y: from.y + from.height / 2 };
    await commands.drag(grab, {
      x: to.x + to.width / 2 - (low.x + low.width / 2 - grab.x),
      y: to.y + to.height / 2,
    });
    await wrote(() => sent("PATCH", OPTION), 1);
    expect(optionOrder(prop)).toEqual(["Low", "Urgent", "High", "Medium"]);
    expect(sent("PATCH", OPTION)[0].body).toEqual({ afterId: null });

    // A select sorts by its option order, so Low now comes first.
    await expect.poll(() => columnOrder("Todo")).toEqual(["Aardvark", "Beetle"]);
  });

  test("the keyboard moves an option, and the columns follow it", async () => {
    const data = newProject();
    const { sent } = await draw(data, undefined, keepsOptionMoves(data));
    await expect.poll(() => columnNames().slice(1, 3)).toEqual(["BACKLOG", "TODO"]);

    const todo = propertyOf(data, "Status").options[2].id;
    const status = propertyBox("Status");
    const grip = status.getByRole("button", { name: "Move the option Backlog" });
    (grip.element() as HTMLElement).focus();

    /* Space lifts the option, the arrows move it, Space puts it down. Status
       carries no dates, so its options sit in a row and move right. */
    await keyboardDrag(grip, "{ArrowRight}");

    await expect.poll(() => optionOrder(status).slice(1, 3)).toEqual(["Todo", "Backlog"]);
    await wrote(() => sent("PATCH", OPTION), 1);
    expect(sent("PATCH", OPTION)[0].body).toEqual({ afterId: todo });
    await expect.poll(() => columnNames().slice(1, 3)).toEqual(["TODO", "BACKLOG"]);
  });

  test("a refused new property keeps its name and options, and no name says so", async () => {
    const POSTS = /^\/api\/projects\/[0-9a-f-]+\/properties$/;
    const { sent } = await renderWithBoard(<PropertiesPanel />, newProject(), ({ method, path }) =>
      method === "POST" && POSTS.test(path)
        ? { status: 409, body: { error: "A property called Stage already exists." } }
        : undefined,
    );
    const name = page.getByLabelText("New property name");
    const add = page.getByRole("button", { name: "Add property" });

    await add.click();
    await expect.element(page.getByText("Give the property a name first.")).toBeVisible();
    await expect.element(name).toHaveAttribute("aria-invalid", "true");
    await expect.element(name).toHaveFocus();
    expect(sent("POST", POSTS)).toEqual([]);

    await name.fill("Stage");
    await expect.element(page.getByText("Give the property a name first.")).not.toBeInTheDocument();
    const options = page.getByLabelText("Options of the new property");
    await options.fill("Draft\nLive");
    await add.click();
    await wrote(() => sent("POST", POSTS), 1);
    await expect.element(add).not.toHaveAttribute("aria-busy");
    await expect.element(name).toHaveValue("Stage");
    await expect.element(options).toHaveValue("Draft\nLive");
  });

  test("text, number and checkbox properties keep their value", async () => {
    // Making them: the page sends the type each was given.
    const made = await renderWithBoard(<PropertiesPanel />, newProject());
    for (const [name, type] of [
      ["Owner note", "Text"],
      ["Points", "Number"],
      ["Blocked", "Checkbox"],
    ] as const) {
      await page.getByLabelText("New property name").fill(name);
      await choose(page.getByLabelText("Type of the new property"), type);
      await page.getByRole("button", { name: "Add property" }).click();
      // The boxes empty once the property is made, and not before.
      await expect.element(page.getByLabelText("New property name")).toHaveValue("");
    }
    const POSTS = /^\/api\/projects\/[0-9a-f-]+\/properties$/;
    await wrote(() => made.sent("POST", POSTS), 3);
    expect(made.sent("POST", POSTS).map((s) => s.body)).toEqual([
      { name: "Owner note", type: "text" },
      { name: "Points", type: "number" },
      { name: "Blocked", type: "checkbox" },
    ]);
    await made.screen.unmount();

    // Filling them in on a task: the panel sends each value as typed.
    const data = newProject();
    for (const [name, type] of [
      ["Owner note", "text"],
      ["Points", "number"],
      ["Blocked", "checkbox"],
    ] as const) {
      data.properties.push({
        id: `00000000-0000-4000-8000-9${String(data.properties.length).padStart(11, "0")}`,
        name,
        type,
        position: `b000000${data.properties.length}`,
        config: {},
        options: [],
      });
    }
    const task = withTask(data, "All the types", { Status: "Todo" });
    const { sent } = await renderWithBoard(
      <BoardShell initialTask={task.key} />,
      data,
      servingPanel(data).answer,
    );

    const panel = byTestId("task-panel");
    // An empty field says what a column says: "No points", not "Empty".
    const note = panel.getByPlaceholder("No owner note");
    const points = panel.getByPlaceholder("No points");
    await note.fill("Ask Ada");
    await userEvent.keyboard("{Enter}");
    await points.fill("8");
    await userEvent.keyboard("{Enter}");
    await panel.getByRole("switch").click();
    await expect.element(panel.getByRole("switch")).toHaveAttribute("aria-checked", "true");

    const VALUE = /^\/api\/tasks\/[0-9a-f-]+\/values\/[0-9a-f-]+$/;
    await wrote(() => sent("PUT", VALUE), 3);
    expect(sent("PUT", VALUE).map((s) => (s.body as { value: unknown }).value)).toEqual([
      "Ask Ada",
      8,
      true,
    ]);
  });
});

/** Wraps `fetch` once more, so a test can hold one answer until it lets go. */
function around(
  hook: (path: string, pass: () => Promise<Response>) => Promise<Response> | undefined,
) {
  const before = globalThis.fetch;
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
    const pass = () => before(input, init);
    return hook(new URL(String(input), location.origin).pathname, pass) ?? pass();
  });
}

/** A promise held until `release` is called. */
function holding() {
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  return { held, release };
}

/* Each test below was a test of `e2e/settings.spec.ts`, and its name is the
   name it had there. What the counts answer on a real database is
   `properties-route.test.ts`. */
describe("Settings", () => {
  /* The moment worth testing is the one a fast machine never shows: the
     question is on screen and does not yet name its cost. It must not be
     answerable in that moment. That the board read carries no count is the
     route test's half. */
  test("the delete row counts the values, and the board read does not", async () => {
    const data = newProject();
    withTask(data, "One task with a status", { Status: "Todo" });
    const status = propertyOf(data, "Status");
    await renderWithBoard(<PropertiesPanel />, data, ({ method, path }) =>
      method === "GET" && path === `/api/properties/${status.id}/count`
        ? { body: { values: 1 } }
        : undefined,
    );
    const { held, release } = holding();
    around((path, pass) => (path.endsWith("/count") ? held.then(pass) : undefined));

    await propertyBox("Status").getByRole("button", { name: "Delete the property Status" }).click();
    const yes = page.getByRole("button", { name: "Yes, delete" });
    await expect
      .element(page.getByText("Delete Status? Counting what goes with it…"))
      .toBeVisible();
    await expect.element(yes).toBeDisabled();

    release();
    await expect.element(yes).toBeEnabled();
    await expect
      .element(page.getByText("Delete Status? 6 options and 1 value go with it."))
      .toBeVisible();
  });

  test("deleting an option asks first, and names the tasks that lose it", async () => {
    const data = newProject();
    withTask(data, "Holds urgent", { Status: "Todo", Priority: "Urgent" });
    const urgent = optionOf(data, "Priority", "Urgent");
    // The server's board, which loses the option when the delete lands.
    const server = structuredClone(data);
    const { sent } = await renderWithBoard(<PropertiesPanel />, data, ({ method, path }) => {
      if (method === "DELETE" && path === `/api/options/${urgent}`) {
        const priority = propertyOf(server, "Priority");
        priority.options = priority.options.filter((o) => o.id !== urgent);
        return { body: { ok: true } };
      }
      if (method === "GET" && path.endsWith("/board")) return { body: server };
      if (method !== "GET" || !path.endsWith("/count")) return undefined;
      return { body: { tasks: path === `/api/options/${urgent}/count` ? 1 : 0 } };
    });
    const box = propertyBox("Priority");
    const chipOf = box.getByLabelText("Name of the option Urgent");

    await box.getByRole("button", { name: "Delete the option Urgent" }).click();
    await expect.element(page.getByText("Delete Urgent? 1 task loses it.")).toBeVisible();

    // Nothing goes until the question is answered.
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect.element(chipOf).toBeVisible();
    expect(sent("DELETE")).toEqual([]);

    await box.getByRole("button", { name: "Delete the option Urgent" }).click();
    await page.getByRole("button", { name: "Yes, delete" }).click();
    await wrote(() => sent("DELETE", OPTION), 1);
    expect(sent("DELETE", OPTION)[0].path).toBe(`/api/options/${urgent}`);
    await gone(chipOf);

    // An option nobody holds says so, rather than a count of nought.
    await box.getByRole("button", { name: "Delete the option Low" }).click();
    await expect.element(page.getByText("Delete Low? No task holds it.")).toBeVisible();
  });

  /* The first count is held, and the person moves on to another option before
     it lands. The late answer must not name the second option's cost. */
  test("an option count names its own option, and counts a label list", async () => {
    const data = newProject();
    withTask(data, "Holds bug and ux", { Status: "Todo", Labels: ["bug", "ux"] });
    const feature = optionOf(data, "Labels", "feature");
    await renderWithBoard(<PropertiesPanel />, data, ({ method, path }) => {
      if (method !== "GET" || !path.endsWith("/count")) return undefined;
      return { body: { tasks: path === `/api/options/${feature}/count` ? 0 : 1 } };
    });
    const { held, release } = holding();
    let late: Promise<Response> | null = null;
    around((path, pass) => {
      if (path !== `/api/options/${feature}/count`) return undefined;
      late = held.then(pass);
      return late;
    });

    const box = propertyBox("Labels");
    await box.getByRole("button", { name: "Delete the option feature" }).click();
    await expect
      .element(page.getByText("Delete feature? Counting the tasks that hold it…"))
      .toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();

    await box.getByRole("button", { name: "Delete the option ux" }).click();
    await expect.element(page.getByText("Delete ux? 1 task loses it.")).toBeVisible();

    release();
    await late;
    await pause(50);
    await expect.element(page.getByText("Delete ux? 1 task loses it.")).toBeVisible();
    expect(page.getByText(/^Delete feature\?/).elements()).toHaveLength(0);
  });
});

describe("Settings on a phone", () => {
  afterEach(() => page.viewport(1440, 900));

  test("the properties page fits the screen, down to the option marks", async () => {
    await page.viewport(390, 780);
    await renderWithBoard(<PropertiesPanel />, newProject());

    await expect.element(page.getByRole("heading", { name: "Properties" })).toBeVisible();
    // Six properties of the new project, four of them with options.
    await expect.poll(() => byTestId("property-box").elements()).toHaveLength(6);

    const doc = document.documentElement;
    expect(Math.max(doc.scrollWidth - doc.clientWidth, 0)).toBe(0);
    // Every box draws the whole of its own text.
    const names = [
      ...document.querySelectorAll<HTMLInputElement>('input[aria-label$=" property"]'),
    ];
    expect(names).toHaveLength(6);
    for (const name of names) {
      const cut = name.scrollWidth - name.clientWidth;
      expect(cut, `"${name.value}" is cut off by ${cut} px`).toBeLessThanOrEqual(0);
    }
    // The option grips say "Move" too, so the property grips are named in full.
    const words = names.map((b) => b.value);
    forAFinger(page.getByRole("button", { name: new RegExp(`^Move (${words.join("|")})$`) }), 6);
    forAFinger(page.getByRole("button", { name: /^Colour of / }), 20);
    forAFinger(page.getByRole("button", { name: /^Delete the option / }), 20);
    forAFinger(page.getByRole("button", { name: /^Move the option / }), 20);
  });
});

/** A finger needs 24 px each way, whatever a mouse would settle for. */
function forAFinger(targets: Locator, count: number) {
  const all = targets.elements();
  expect(all).toHaveLength(count);
  for (const target of all) {
    const label = target.getAttribute("aria-label");
    const at = target.getBoundingClientRect();
    expect(at.width, `${label} is ${at.width} px wide`).toBeGreaterThanOrEqual(24);
    expect(at.height, `${label} is ${at.height} px tall`).toBeGreaterThanOrEqual(24);
  }
}

describe("What uses a property", () => {
  test("a property shows what uses it, and the GROUPABLE badge is gone", async () => {
    const data = withPhases(newProject());
    const status = propertyOf(data, "Status");
    data.views.push({
      ...data.views[0],
      id: "00000000-0000-4000-9000-00000000a001",
      name: "Plan",
      kind: "roadmap",
      isDefault: false,
    });
    expect(data.views[0].groupById).toBe(status.id);
    await renderWithBoard(<PropertiesPanel />, data);

    const boxOf = (name: string) =>
      [...document.querySelectorAll('[data-testid="property-box"]')].find((box) =>
        [...box.querySelectorAll("input")].some((i) => i.value === name),
      )!;
    await expect.poll(() => boxOf("Status")).toBeTruthy();
    const use = (name: string) =>
      boxOf(name).querySelector('[data-testid="property-use"]')?.textContent ?? null;
    expect(use("Status")).toBe("Columns of Board · Rows of Plan");
    expect(use("Phase")).toBe("Columns of Phases");
    // A property nothing uses says nothing.
    expect(use("Priority")).toBeNull();
    expect(document.body.textContent).not.toMatch(/groupable/i);
  });
});

describe("The role strip", () => {
  const tiles = () =>
    (byTestId("role-strip").getByTestId("role-tile").elements() as HTMLElement[]).map((t) =>
      [...t.children].map((c) => c.textContent).join(" "),
    );
  const tags = (name: string) =>
    [...propertyBox(name).element().querySelectorAll("span[title]")].map((t) => t.textContent);

  /* A project with every role on: Kind holds the types, Status says done,
     Phase holds the releases and Sprint the sprints. */
  function allFour(): BoardData {
    const data = withPhases(newProject());
    const phase = propertyOf(data, "Phase");
    const status = propertyOf(data, "Status");
    const kind = {
      ...phase,
      id: "00000000-0000-4000-9000-00000000b001",
      name: "Kind",
      position: "y",
      options: ["Bug", "Story", "Chore"].map((name, i) => ({
        ...phase.options[0],
        id: `00000000-0000-4000-9000-00000000b10${i}`,
        name,
        position: String(i),
      })),
    };
    const sprint = {
      ...phase,
      id: "00000000-0000-4000-9000-00000000b002",
      name: "Sprint",
      type: "iteration" as const,
      position: "z",
      config: { cadence: { length: 14 } },
      options: [],
    };
    data.properties.push(kind, sprint);
    data.project.typeBy = kind.id;
    data.project.releaseBy = phase.id;
    data.project.sprintBy = sprint.id;
    data.project.doneWhen = {
      propertyId: status.id,
      optionIds: [optionOf(data, "Status", "Done")],
    };
    return data;
  }

  test("with all four roles set, each tile names its property and its answer", async () => {
    const data = allFour();
    await renderWithBoard(<PropertiesPanel />, data);
    await expect.element(byTestId("role-strip")).toBeVisible();
    expect(tiles()).toEqual([
      "The types Kind · 3 types",
      "Done when Status is Done",
      "The releases Phase",
      "The sprints Sprint · 14 days",
    ]);
    const done = byTestId("role-tile").nth(1).element();
    const dot = done.querySelector<HTMLElement>("[aria-hidden]")!;
    expect(dot.style.background).not.toBe("");
    // The role is a tag after the type, and the quiet line no longer says it.
    expect(tags("Kind")).toContain("The types");
    expect(tags("Status")).toContain("Done when");
    expect(tags("Phase")).toContain("The releases");
    expect(tags("Sprint")).toContain("The sprints");
    expect(tags("Priority").some((t) => /^The |Done when/.test(t ?? ""))).toBe(false);
    expect(document.body.textContent).not.toMatch(/·\s*The (types|releases|sprints)/);
    for (const name of ["Kind", "Phase", "Sprint"])
      expect(propertyBox(name).element().id).toBe(`prop-${propertyOf(data, name).id}`);
  });

  for (const [width, height] of [
    [1440, 900],
    [390, 844],
  ] as const) {
    test(`every tile is as tall as the others at ${width} px`, async () => {
      await page.viewport(width, height);
      // One off with a long line beside three set with one line each.
      const data = allFour();
      data.project.typeBy = null;
      await renderWithBoard(<PropertiesPanel />, data);
      await expect.element(byTestId("role-strip")).toBeVisible();
      const heights = (byTestId("role-tile").elements() as HTMLElement[]).map(
        (t) => t.getBoundingClientRect().height,
      );
      expect(heights).toHaveLength(4);
      expect(new Set(heights).size).toBe(1);
      await page.viewport(1440, 900);
    });
  }

  test("pressing a set tile moves focus to its property's name", async () => {
    const data = allFour();
    await renderWithBoard(<PropertiesPanel />, data);
    const tile = byTestId("role-tile").filter({ hasText: "The sprints" });
    await expect.element(tile).toHaveAttribute("href", `#prop-${propertyOf(data, "Sprint").id}`);
    await tile.click();
    await expect.element(page.getByLabelText("Name of the Sprint property")).toHaveFocus();
    await byTestId("role-tile").filter({ hasText: "Done when" }).click();
    await expect.element(page.getByLabelText("Name of the Status property")).toHaveFocus();
  });

  test("more than two done options read the first two and a count", async () => {
    const data = allFour();
    data.project.doneWhen!.optionIds = ["Todo", "Ready", "Done"].map((o) =>
      optionOf(data, "Status", o),
    );
    await renderWithBoard(<PropertiesPanel />, data);
    await expect.element(byTestId("role-strip")).toBeVisible();
    expect(tiles()[1]).toBe("Done when Status is Todo, Ready +1");
  });

  test("with no role set, every tile reads Not set and what that means", async () => {
    const data = newProject();
    await renderWithBoard(<PropertiesPanel />, data);
    await expect.element(byTestId("role-strip")).toBeVisible();
    expect(tiles()).toEqual([
      "The types Not set Every task shows every property. Pick ▾",
      "Done when Not set Only archived tasks are done. Pick ▾",
      "The releases Not set No releases. Use releases",
      "The sprints Not set No sprints. Use sprints",
    ]);
    expect(byTestId("role-strip").element().querySelector("a")).toBeNull();
    expect(
      document.querySelectorAll(
        '[data-testid="property-box"] span[title]:not([data-testid="property-use"])',
      ).length,
    ).toBe(data.properties.length);
  });

  const writes = (sent: () => Sent[]) => sent().filter((r) => r.method !== "GET");
  const offTile = (name: string) => byTestId("role-tile").filter({ hasText: name });

  test("an admin picks Done when from the tile, and its last option is saved", async () => {
    const data = newProject();
    const status = propertyOf(data, "Status");
    const { sent } = await renderWithBoard(<PropertiesPanel />, data, ({ method, path }) => {
      if (method === "PATCH" && /^\/api\/projects\/[0-9a-f-]+$/.test(path))
        data.project.doneWhen = { propertyId: status.id, optionIds: [status.options.at(-1)!.id] };
      return undefined;
    });
    await offTile("Done when").getByRole("button", { name: "Pick ▾" }).click();
    const menu = page.getByRole("menu", { name: "Which property says a task is done?" });
    await expect.element(menu).toBeVisible();
    const said = menu.element().textContent ?? "";
    expect(said.startsWith("Which property says a task is done?")).toBe(true);
    expect(said.endsWith("You tick its done options on the property.")).toBe(true);
    const item = menu.getByRole("menuitem").filter({ hasText: "Status" });
    await expect.element(item).toHaveTextContent(`StatusSelect · ${status.options.length} options`);
    // Only a select with an option to name is offered.
    for (const el of menu.getByRole("menuitem").elements())
      expect(el.textContent).toMatch(/^.+Select · [1-9]\d* options?$/);
    await item.click();
    await expect.poll(() => writes(sent).length).toBe(1);
    expect(writes(sent)[0]).toMatchObject({
      method: "PATCH",
      path: `/api/projects/${data.project.id}`,
      body: { doneWhen: { propertyId: status.id, optionIds: [optionOf(data, "Status", "Done")] } },
    });
    await gone(menu);
    await expect.element(page.getByLabelText("Name of the Status property")).toHaveFocus();
    expect(tiles()[1]).toBe("Done when Status is Done");
  });

  test("an admin picks the types select from the keyboard, and typeBy is saved", async () => {
    const data = newProject();
    const selects = data.properties.filter((p) => p.type === "select");
    expect(selects.length).toBeGreaterThan(1);
    const { sent } = await renderWithBoard(<PropertiesPanel />, data);
    const pick = offTile("The types").getByRole("button", { name: "Pick ▾" });
    await pick.click();
    const menu = page.getByRole("menu", { name: "Which property holds the types?" });
    const items = menu.getByRole("menuitem");
    await expect.element(items.first()).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await gone(menu);
    await expect.element(pick).toHaveFocus();
    await pick.click();
    await expect.element(items.first()).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(items.nth(1)).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => writes(sent).length).toBe(1);
    expect(writes(sent)[0]).toMatchObject({
      method: "PATCH",
      path: `/api/projects/${data.project.id}`,
      body: { typeBy: selects[1].id },
    });
    await expect
      .element(page.getByLabelText(`Name of the ${selects[1].name} property`))
      .toHaveFocus();
  });

  test("a click outside closes the menu and sends nothing", async () => {
    const data = newProject();
    const { sent } = await renderWithBoard(<PropertiesPanel />, data);
    await offTile("The types").getByRole("button", { name: "Pick ▾" }).click();
    await expect.element(page.getByRole("menu")).toBeVisible();
    await byTestId("role-tile")
      .filter({ hasText: "The releases" })
      .getByText("No releases.")
      .click();
    await gone(page.getByRole("menu"));
    expect(writes(sent)).toEqual([]);
  });

  test("Use releases on the tile turns releases on through the releases route", async () => {
    const data = newProject();
    const { sent } = await renderWithBoard(<PropertiesPanel />, data);
    await offTile("The releases").getByRole("button", { name: "Use releases" }).click();
    await expect.poll(() => writes(sent).length).toBe(1);
    expect(writes(sent)[0]).toMatchObject({
      method: "POST",
      path: `/api/projects/${data.project.id}/releases`,
    });
  });

  test("Use sprints opens a form with a length and a first day, and only its button sends", async () => {
    const data = newProject();
    const { sent } = await renderWithBoard(<PropertiesPanel />, data);
    const tile = offTile("The sprints");
    await tile.getByRole("button", { name: "Use sprints" }).click();
    const form = page.getByRole("form", { name: "Use sprints" });
    const length = form.getByLabelText("Sprint length in days");
    const start = form.getByLabelText("First day of the first sprint");
    await expect.element(length).toHaveValue("14");
    await expect.element(start).toHaveValue(data.today);
    await expect.element(length).toHaveFocus();
    // Typing and leaving a box sends nothing: the form makes a thing.
    await length.fill("7");
    await start.fill("2026-11-02");
    await start.element().dispatchEvent(new FocusEvent("blur"));
    await pause(100);
    expect(writes(sent)).toEqual([]);
    await userEvent.keyboard("{Escape}");
    await gone(form);
    expect(writes(sent)).toEqual([]);
    await tile.getByRole("button", { name: "Use sprints" }).click();
    await expect.element(form).toBeVisible();
    await form.getByLabelText("Sprint length in days").fill("7");
    await form.getByLabelText("First day of the first sprint").fill("2026-11-02");
    await form.getByRole("button", { name: "Use sprints" }).click();
    await expect.poll(() => writes(sent).length).toBe(1);
    expect(writes(sent)[0]).toMatchObject({
      method: "POST",
      path: `/api/projects/${data.project.id}/sprints`,
      body: { length: 7, startAt: "2026-11-02" },
    });
  });

  test("a member sees no Pick and no Use button, only Not set", async () => {
    const data = newProject();
    data.project.role = "member";
    await renderWithBoard(<PropertiesPanel />, data);
    await expect.element(byTestId("role-strip")).toBeVisible();
    expect(byTestId("role-strip").element().querySelector("button")).toBeNull();
    expect(tiles()).toEqual([
      "The types Not set Every task shows every property.",
      "Done when Not set Only archived tasks are done.",
      "The releases Not set No releases.",
      "The sprints Not set No sprints.",
    ]);
  });

  test("a member reads the same strip", async () => {
    const data = allFour();
    data.project.role = "member";
    await renderWithBoard(<PropertiesPanel />, data);
    await expect.element(byTestId("role-strip")).toBeVisible();
    expect(tiles()[0]).toBe("The types Kind · 3 types");
  });
});

describe("The Done when panel", () => {
  const PROJECT = /^\/api\/projects\/[0-9a-f-]+$/;
  const panel = () => propertyBox("Status").getByTestId("role-panel");
  const pill = (name: string) => panel().getByRole("button", { name, exact: true });
  const tiles = () =>
    (byTestId("role-tile").elements() as HTMLElement[]).map((t) =>
      [...t.children].map((c) => c.textContent).join(" "),
    );

  /** A new project whose Status says done at Done, with Won't do and a Points property. */
  function doneBoard() {
    const data = newProject();
    const status = propertyOf(data, "Status");
    status.options.push({
      ...status.options[0],
      id: "00000000-0000-4000-8000-0000000000aa",
      name: "Won't do",
      position: "a9999999",
    });
    data.properties.push({
      ...status,
      id: "00000000-0000-4000-8000-0000000000bb",
      name: "Points",
      type: "number",
      position: "zz",
      config: {},
      options: [],
    });
    data.project.doneWhen = {
      propertyId: status.id,
      optionIds: [optionOf(data, "Status", "Done")],
    };
    return data;
  }

  /* The project route keeps what it is sent, and the board read answers it. */
  const keeps =
    (data: BoardData): Answer =>
    ({ method, path, body }) => {
      if (method === "PATCH" && PROJECT.test(path)) {
        data.project = { ...data.project, ...(body as object) };
        return { body: { project: data.project } };
      }
      return undefined;
    };

  test("the property that says done carries Turn off, the done options and Progress by", async () => {
    const data = doneBoard();
    await renderWithBoard(<PropertiesPanel />, data, keeps(data));
    await expect.element(panel()).toBeVisible();
    await expect.element(panel().getByText("Status says when a task is done.")).toBeVisible();
    await expect
      .element(panel().getByRole("button", { name: "Turn off Done when" }))
      .toHaveTextContent("Turn off");
    await expect.element(pill("Done")).toHaveAttribute("aria-pressed", "true");
    await expect.element(pill("Won't do")).toHaveAttribute("aria-pressed", "false");
    await expect
      .element(panel().getByLabelText("Progress by", { exact: true }))
      .toHaveTextContent("Tasks");
    expect(panel().element().textContent).toContain("What a dated column counts as done.");
    expect(propertyBox("Status").element().textContent).toContain(
      "A done task frees what it blocks, fills progress and ships.",
    );
    // No other property carries it.
    expect(byTestId("role-panel").elements()).toHaveLength(1);
  });

  test("a pill press saves at once, and the last one off turns Done when off", async () => {
    const data = doneBoard();
    const status = propertyOf(data, "Status");
    const id = (name: string) => optionOf(data, "Status", name);
    const { sent } = await renderWithBoard(<PropertiesPanel />, data, keeps(data));
    const patches = () => sent("PATCH", PROJECT);

    await pill("Won't do").click();
    await expect.poll(() => patches().length).toBe(1);
    expect(patches()[0].body).toEqual({
      doneWhen: { propertyId: status.id, optionIds: [id("Done"), id("Won't do")] },
    });
    await expect.element(pill("Won't do")).toHaveAttribute("aria-pressed", "true");
    await expect.element(pill("Won't do")).toBeEnabled();

    await pill("Done").click();
    await expect.poll(() => patches().length).toBe(2);
    expect(patches()[1].body).toEqual({
      doneWhen: { propertyId: status.id, optionIds: [id("Won't do")] },
    });
    await expect.element(pill("Won't do")).toBeEnabled();

    await pill("Won't do").click();
    await expect.poll(() => patches().length).toBe(3);
    expect(patches()[2].body).toEqual({ doneWhen: null });
    await gone(byTestId("role-panel"));
    expect(tiles()[1]).toBe("Done when Not set Only archived tasks are done. Pick ▾");
  });

  test("Turn off saves no Done when, and the tile reads Not set", async () => {
    const data = doneBoard();
    const { sent } = await renderWithBoard(<PropertiesPanel />, data, keeps(data));
    await panel().getByRole("button", { name: "Turn off Done when" }).click();
    await expect.poll(() => sent("PATCH", PROJECT).length).toBe(1);
    expect(sent("PATCH", PROJECT)[0].body).toEqual({ doneWhen: null });
    await gone(byTestId("role-panel"));
    expect(tiles()[1]).toBe("Done when Not set Only archived tasks are done. Pick ▾");
  });

  test("Progress by saves progressBy from the panel", async () => {
    const data = doneBoard();
    const { sent } = await renderWithBoard(<PropertiesPanel />, data, keeps(data));
    const box = panel().getByLabelText("Progress by", { exact: true });
    await box.click();
    await page.getByRole("option", { name: "Points", exact: true }).click();
    await expect.poll(() => sent("PATCH", PROJECT).length).toBe(1);
    expect(sent("PATCH", PROJECT)[0].body).toEqual({ progressBy: propertyOf(data, "Points").id });
    await expect.element(box).toHaveTextContent("Points");
  });

  test("a member reads the panel with no Turn off, and cannot change it", async () => {
    const data = doneBoard();
    data.project.role = "member";
    const { sent } = await renderWithBoard(<PropertiesPanel />, data, keeps(data));
    await expect.element(panel()).toBeVisible();
    expect(
      panel()
        .getByRole("button", { name: /^Turn off/ })
        .elements(),
    ).toHaveLength(0);
    for (const name of ["Done", "Won't do"]) await expect.element(pill(name)).toBeDisabled();
    await expect.element(pill("Done")).toHaveAttribute("aria-pressed", "true");
    const box = panel().getByLabelText("Progress by", { exact: true });
    await expect.element(box).toBeDisabled();
    await box.click({ force: true });
    await pause(100);
    expect(sent("PATCH", PROJECT)).toHaveLength(0);
  });
});

describe("The page note and the grips", () => {
  test("the notes say what the page is, and the grip says what a drag does", async () => {
    const data = newProject();
    const drawn = await renderWithBoard(<PropertiesPanel />, data);
    await expect
      .element(
        page.getByText(
          "Every field on a task is a property you made. Some of them also play a role for the whole board.",
        ),
      )
      .toBeVisible();
    expect(document.body.textContent).not.toMatch(/Drag a property/);
    await expect
      .element(page.getByRole("button", { name: "Move Priority", exact: true }))
      .toHaveAttribute("title", "Drag to change the order of the fields in the task panel");
    const option = propertyOf(data, "Priority").options[0].name;
    await expect
      .element(page.getByRole("button", { name: `Move the option ${option}`, exact: true }))
      .toHaveAttribute("title", "Drag to change the order of its columns and its sort");
    await drawn.screen.unmount();

    await renderWithBoard(<ViewsPanel />, data);
    await expect
      .element(page.getByText(/^A view is one way of looking at the same tasks\./))
      .toBeVisible();
    expect(document.body.textContent).not.toMatch(/Drag a view/);
    await expect
      .element(page.getByRole("button", { name: "Reorder the view Board", exact: true }))
      .toHaveAttribute(
        "title",
        "Drag to change where it sits, here and in the strip above the board",
      );
  });
});

describe("An option's icon", () => {
  // A phone test must not leave the next one at phone width.
  afterEach(() => page.viewport(1280, 900));

  /* The fixture's options carry no icon, so Urgent is given the one a new
     project gives it. */
  const signed = () => {
    const data = newProject();
    propertyOf(data, "Priority").options[0].icon = "OctagonAlert";
    return data;
  };
  const urgentLook = () =>
    propertyBox("Priority").getByRole("button", { name: "Colour of Urgent" });
  const iconCells = () => page.getByRole("listbox", { name: "Icon of Urgent" }).getByRole("option");

  test("picking an icon saves it at once, closes, and the button wears it", async () => {
    const data = signed();
    const { sent } = await draw(data);
    const look = urgentLook();
    // The new project's Urgent carries a sign, so the button wears it.
    await expect.poll(() => look.element().querySelector("svg")?.dataset.icon).toBe("OctagonAlert");

    await look.click();
    const cells = iconCells();
    // Every icon of the catalogue, named in words, the current one marked.
    expect(cells.elements()).toHaveLength(OPTION_ICONS.length);
    await expect.element(cells.nth(1)).toHaveAccessibleName("Book open");
    await expect.element(cells.nth(1)).toHaveAttribute("title", "Book open");
    await expect
      .element(page.getByRole("option", { name: "Octagon alert" }))
      .toHaveAttribute("aria-selected", "true");

    await page.getByRole("option", { name: "Signal high" }).click();
    await wrote(() => sent("PATCH", OPTION), 1);
    expect(sent("PATCH", OPTION)[0].body).toEqual({ icon: "SignalHigh" });
    await expect
      .element(page.getByRole("dialog", { name: "Colour and icon of Urgent" }))
      .not.toBeInTheDocument();
    await expect.poll(() => look.element().querySelector("svg")?.dataset.icon).toBe("SignalHigh");
  });

  test("No icon clears it, and the button goes back to the colour", async () => {
    const data = signed();
    const { sent } = await draw(data);
    const look = urgentLook();
    await look.click();
    await page.getByRole("button", { name: "No icon" }).click();
    await wrote(() => sent("PATCH", OPTION), 1);
    expect(sent("PATCH", OPTION)[0].body).toEqual({ icon: null });
    await expect.poll(() => look.element().querySelector("svg")).toBeNull();
    expect((look.element() as HTMLElement).style.backgroundColor).toBe("rgb(224, 87, 77)");
  });

  test("the grid is one tab stop, walked by the arrows", async () => {
    const data = signed();
    const { sent } = await draw(data);
    const look = urgentLook();
    await look.click();
    const cells = iconCells().elements() as HTMLButtonElement[];
    // One stop, on the current icon.
    const stops = cells.filter((c) => c.tabIndex === 0);
    expect(stops.map((c) => c.getAttribute("aria-label"))).toEqual(["Octagon alert"]);

    stops[0].focus();
    const at = OPTION_ICONS.indexOf("OctagonAlert");
    await userEvent.keyboard("{ArrowLeft}");
    expect(document.activeElement).toBe(cells[at - 1]);
    await userEvent.keyboard("{ArrowUp}");
    expect(document.activeElement).toBe(cells[at - 1 - 8]);
    await userEvent.keyboard("{ArrowDown}{ArrowRight}");
    expect(document.activeElement).toBe(cells[at]);
    await userEvent.keyboard("{Home}");
    expect(document.activeElement).toBe(cells[0]);
    expect(cells.filter((c) => c.tabIndex === 0)).toEqual([cells[0]]);

    // Escape closes and hands the focus back to the button.
    await userEvent.keyboard("{Escape}");
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    expect(document.activeElement).toBe(look.element());
    expect(sent("PATCH", OPTION)).toHaveLength(0);

    // Enter picks, as Space does.
    await look.click();
    (iconCells().elements() as HTMLButtonElement[]).find((c) => c.tabIndex === 0)!.focus();
    await userEvent.keyboard("{End}{Enter}");
    await wrote(() => sent("PATCH", OPTION), 1);
    expect(sent("PATCH", OPTION)[0].body).toEqual({ icon: OPTION_ICONS.at(-1) });
    expect(document.activeElement).toBe(look.element());
    await look.click();
    (iconCells().elements() as HTMLButtonElement[]).find((c) => c.tabIndex === 0)!.focus();
    await userEvent.keyboard("{Home} ");
    await wrote(() => sent("PATCH", OPTION), 2);
    expect(sent("PATCH", OPTION)[1].body).toEqual({ icon: "Book" });
  });

  test("a search narrows the icons, and Enter picks the first one found", async () => {
    const data = signed();
    const { sent } = await draw(data);
    const look = urgentLook();
    await look.click();
    const box = page.getByRole("searchbox", { name: "Search icons for Urgent" });
    // With a mouse the box has the focus, so typing finds at once.
    await expect.element(box).toHaveFocus();

    await userEvent.keyboard("bug");
    await expect
      .poll(() =>
        iconCells()
          .elements()
          .map((c) => c.getAttribute("aria-label")),
      )
      .toEqual(["Bug"]);

    // Nothing found says so, and Enter then writes nothing.
    await userEvent.keyboard("zz");
    await expect.element(page.getByText("No icon matches “bugzz”.")).toBeVisible();
    await userEvent.keyboard("{Enter}");
    expect(sent("PATCH", OPTION)).toHaveLength(0);

    // The down arrow steps into the grid.
    await userEvent.keyboard("{Backspace}{Backspace}{ArrowDown}");
    expect(document.activeElement).toBe(iconCells().elements()[0]);

    await box.click();
    await userEvent.keyboard("{Enter}");
    await wrote(() => sent("PATCH", OPTION), 1);
    expect(sent("PATCH", OPTION)[0].body).toEqual({ icon: "Bug" });
    expect(document.activeElement).toBe(look.element());

    // The box starts empty the next time, with every icon.
    await look.click();
    await expect.element(box).toHaveValue("");
    expect(iconCells().elements()).toHaveLength(OPTION_ICONS.length);
  });

  test("the grid opens on the picked icon, even near the end of the list", async () => {
    const data = signed();
    propertyOf(data, "Priority").options[0].icon = "Ban";
    await draw(data);
    await urgentLook().click();
    const grid = page.getByRole("listbox", { name: "Icon of Urgent" }).element();
    const cell = page.getByRole("option", { name: "Ban" }).element();
    // The grid scrolls, and the picked icon is inside what it shows.
    expect(grid.scrollTop).toBeGreaterThan(0);
    const g = grid.getBoundingClientRect();
    const c = cell.getBoundingClientRect();
    expect(c.top).toBeGreaterThanOrEqual(g.top);
    expect(c.bottom).toBeLessThanOrEqual(g.bottom);
  });

  test("on a phone the popover fits the screen", async () => {
    await page.viewport(375, 740);
    await draw(signed());
    // The last option of a row is the one furthest right.
    await propertyBox("Priority").getByRole("button", { name: "Colour of Low" }).click();
    const pop = page.getByRole("dialog", { name: "Colour and icon of Low" }).element();
    // It grows from its button, so it is measured once it has grown.
    await Promise.all(pop.getAnimations().map((a) => a.finished));
    const at = pop.getBoundingClientRect();
    expect(at.left).toBeGreaterThanOrEqual(0);
    expect(at.right).toBeLessThanOrEqual(window.innerWidth);
    expect(pop.scrollWidth - pop.clientWidth).toBe(0);
    const doc = document.documentElement;
    expect(Math.max(doc.scrollWidth - doc.clientWidth, 0)).toBe(0);
    // Every cell is big enough for a finger.
    for (const cell of page
      .getByRole("listbox", { name: "Icon of Low" })
      .getByRole("option")
      .elements()) {
      const box = cell.getBoundingClientRect();
      expect(box.width).toBeGreaterThanOrEqual(24);
      expect(box.height).toBeGreaterThanOrEqual(24);
    }
    const search = page.getByRole("searchbox", { name: "Search icons for Low" }).element();
    expect(search.getBoundingClientRect().height).toBeGreaterThanOrEqual(36);
  });

  test("without the right to change structure, the icon shows and the picker does not open", async () => {
    const data = signed();
    data.project.mayStructure = false;
    await draw(data);
    const look = urgentLook();
    await expect.poll(() => look.element().querySelector("svg")?.dataset.icon).toBe("OctagonAlert");
    await expect.element(look).toBeDisabled();
    await look.click({ force: true });
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  });

  test("a save that fails says so, and the button keeps the old icon", async () => {
    const data = signed();
    await draw(data, undefined, ({ method, path }) =>
      method === "PATCH" && OPTION.test(path)
        ? { status: 500, body: { error: "The change did not save." } }
        : undefined,
    );
    const look = urgentLook();
    await look.click();
    await page.getByRole("option", { name: "Star" }).click();
    await expect.element(byTestId("toast")).toHaveTextContent("The change did not save.");
    await expect.poll(() => look.element().querySelector("svg")?.dataset.icon).toBe("OctagonAlert");
  });
});

describe("A checkbox's icon", () => {
  /* The fixture has no checkbox, so one is added after Status. */
  const withBlocked = (icon: string | null = null) => {
    const data = newProject();
    data.properties.push({
      id: "b0000000-0000-4000-8000-000000000001",
      name: "Blocked",
      type: "checkbox",
      position: "z",
      config: { icon },
      options: [],
    });
    return data;
  };
  const blockedLook = () => propertyBox("Blocked").getByRole("button", { name: "Icon of Blocked" });

  test("an icon pick saves at once, and the button wears it", async () => {
    const { sent } = await draw(withBlocked());
    const look = blockedLook();
    // No icon picked: the button wears what Icon mode falls back to.
    await expect.poll(() => look.element().querySelector("svg")?.dataset.icon).toBe("CheckSquare");
    await look.click();
    const pop = page.getByRole("dialog", { name: "Colour and icon of Blocked" });
    await expect.element(pop).toBeVisible();
    await page.getByRole("option", { name: "Flag", exact: true }).click();
    await wrote(() => sent("PATCH", PROPERTY), 1);
    expect(sent("PATCH", PROPERTY)[0].body).toEqual({ icon: "Flag" });
    await expect.element(pop).not.toBeInTheDocument();
    await expect.poll(() => look.element().querySelector("svg")?.dataset.icon).toBe("Flag");
  });

  test("without the right to change structure, the icon shows and the picker does not open", async () => {
    const data = withBlocked("Flag");
    data.project.mayStructure = false;
    await draw(data);
    const look = blockedLook();
    await expect.poll(() => look.element().querySelector("svg")?.dataset.icon).toBe("Flag");
    await expect.element(look).toBeDisabled();
    await look.click({ force: true });
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  });

  test("a colour pick saves at once, the button wears it, and No colour takes it off", async () => {
    const data = withBlocked("Flag");
    const { sent } = await draw(data);
    const look = blockedLook();
    await expect.poll(() => look.element().dataset.color).toBe("");
    await look.click();
    const colours = page.getByRole("listbox", { name: "Colour of Blocked" });
    await expect.element(colours).toBeVisible();
    await colours.getByRole("option", { name: "Red" }).click();
    await wrote(() => sent("PATCH", PROPERTY), 1);
    expect(sent("PATCH", PROPERTY)[0].body).toEqual({ color: "#e0574d" });
    await expect.poll(() => look.element().dataset.color).toBe("#e0574d");

    await look.click();
    await page.getByRole("button", { name: "No colour" }).click();
    await wrote(() => sent("PATCH", PROPERTY), 2);
    expect(sent("PATCH", PROPERTY)[1].body).toEqual({ color: null });
    await expect.poll(() => look.element().dataset.color).toBe("");
  });
});
