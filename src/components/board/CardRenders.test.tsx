import { memo, useEffect, type ReactNode } from "react";
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { commands, page, userEvent } from "vitest/browser";
import type { BoardData, TaskDTO } from "@/lib/types";
import {
  detailOf,
  newProject,
  optionOf,
  propertyOf,
  minutesAgo,
  renderWithBoard,
  withAgent,
  withRun,
  withTask,
  type Answer,
  type Drawing,
} from "@/test/board";
import { SidebarProvider, useSidebar } from "@/components/ui/SidebarProvider";
import { BoardShell } from "./BoardApp";
import { useBoardActions, type BoardActions } from "./store";
import { TaskCard } from "./TaskCard";
import { TaskRow } from "./TaskRow";

/*
 * A card and a row are `memo`, so they draw again for their own task and for
 * nothing another task does. Each is counted inside its own render, by the
 * task it draws, so a draw for a context it reads is counted as well as one
 * its column asks for.
 */

type Render = (props: { task: TaskDTO; overlay?: boolean }, ref: unknown) => React.ReactNode;
type Memo = { type: { render: Render } };
const drawn: string[] = [];

/* A column and the list each ask `useSameIds` once a draw, and nothing else
   asks it, so its calls count the draws of what holds the cards. */
const canvas = vi.hoisted(() => ({ draws: 0 }));
vi.mock("@/components/ui/useStable", async (original) => {
  const real = await original<typeof import("@/components/ui/useStable")>();
  return {
    ...real,
    useSameIds: (items: readonly { id: string }[]) => {
      canvas.draws++;
      return real.useSameIds(items);
    },
  };
});
const patched = [TaskCard, TaskRow].map((component) => {
  const inner = (component as unknown as Memo).type;
  return { inner, original: inner.render };
});

beforeAll(() => {
  for (const { inner, original } of patched) {
    inner.render = (props, ref) => {
      if (!props.overlay) drawn.push(props.task.id);

      return original(props, ref);
    };
  }
});
afterAll(() => {
  for (const { inner, original } of patched) inner.render = original;
});
beforeEach(() => {
  drawn.length = 0;
});

const held: { actions: BoardActions | null } = { actions: null };
function Probe() {
  const actions = useBoardActions();
  useEffect(() => {
    held.actions = actions;
  });
  return null;
}

/** How many times each task was drawn. */
const countBy = (ids: string[]) => {
  const counts: Record<string, number> = {};
  for (const id of ids) counts[id] = (counts[id] ?? 0) + 1;
  return counts;
};

const LIST_ID = "00000000-0000-4000-8000-0000000000aa";

/** Two hundred cards in two columns. */
function board(list = false): { data: BoardData; tasks: TaskDTO[] } {
  const data = newProject();
  const tasks = Array.from({ length: 200 }, (_, i) =>
    withTask(data, `Card number ${i + 1}`, { Status: i % 2 ? "Todo" : "Backlog" }),
  );
  if (list) {
    for (const view of data.views) view.isDefault = false;
    data.views.push({
      ...data.views[0],
      id: LIST_ID,
      name: "All of it",
      kind: "list",
      position: "z0000000",
      isDefault: true,
    });
  }
  return { data, tasks };
}

/* An opened task is read on its own. Left unanswered, the read reads as a
   task that is gone, and the panel closes the moment it lands. */
function serving(data: BoardData): Answer {
  return ({ method, path, body }) => {
    /* A new task is kept by the server, so the next read still holds it. */
    if (method === "POST" && /^\/api\/projects\/[^/]+\/tasks$/.test(path)) {
      const sent = body as { title: string; values?: TaskDTO["values"] };
      const task = withTask(data, sent.title);
      Object.assign(task.values, sent.values ?? {});
      return { body: { task } };
    }
    const asked = /^\/api\/tasks\/([0-9a-f-]+)$/.exec(path);
    if (method === "GET" && asked) {
      const task = data.tasks.find((t) => t.id === asked[1]);
      if (task) return { body: { task: detailOf(task) } };
    }
  };
}

/** Lets the stream's first read and every write's answer land. */
const settle = () => new Promise((done) => setTimeout(done, 300));

/* Counts every draw of what reads the whole sidebar, so a test can say the
   sidebar was handed nothing new. */
const sidebarDraws = { n: 0, waiting: [] as number[] };
const SidebarProbe = memo(function SidebarProbe({ projectId }: { projectId: string }) {
  const sidebar = useSidebar();
  const waiting = sidebar?.projects.find((p) => p.id === projectId)?.waiting ?? -1;
  /* An effect with no deps runs once a commit, so it counts each draw. */
  useEffect(() => {
    sidebarDraws.n++;
    sidebarDraws.waiting.push(waiting);
  });
  return null;
});

/** The board inside the sidebar, as the layout draws it, looking every `look` ms. */
function inSidebar(data: BoardData, look: number) {
  return function Around(board: ReactNode) {
    return (
      <SidebarProvider
        projects={[
          {
            id: data.project.id,
            key: data.project.key,
            name: data.project.name,
            color: "#7c8cff",
            waiting: 0,
            handedOver: 0,
            agents: [],
            lastAt: null,
          },
        ]}
        lists={[]}
        folded
        look={look}
      >
        {board}
        <SidebarProbe projectId={data.project.id} />
      </SidebarProvider>
    );
  };
}

async function draw(
  data: BoardData,
  testId: "card" | "list-row",
  around?: (board: ReactNode) => ReactNode,
  hold?: Drawing["hold"],
) {
  const screen = await renderWithBoard(
    <>
      <BoardShell initialTask={null} />
      <Probe />
    </>,
    data,
    serving(data),
    { around, hold },
  );
  await expect
    .element(page.getByTestId(testId).filter({ hasText: "Card number 1" }).first())
    .toBeVisible();
  await settle();
  drawn.length = 0;
  return screen;
}

describe("on a board of two hundred cards", () => {
  test("a value written on one task draws only that card", async () => {
    const { data, tasks } = board();
    await draw(data, "card");
    const priority = propertyOf(data, "Priority");

    await held.actions!.setValue(tasks[7].id, priority.id, optionOf(data, "Priority", "High"));
    await settle();
    expect(new Set(drawn)).toEqual(new Set([tasks[7].id]));
  });

  test("a read that changed nothing draws no card, and one that changed one draws one", async () => {
    const { data, tasks } = board();
    const { ring } = await draw(data, "card");

    ring();
    await settle();
    expect(drawn).toEqual([]);

    tasks[42].title = "Renamed elsewhere";
    ring();
    await expect.element(page.getByText("Renamed elsewhere")).toBeVisible();
    await settle();
    expect(new Set(drawn)).toEqual(new Set([tasks[42].id]));
  });

  test("a read that only moved a lease draws no card, and a rename draws the agent's cards", async () => {
    const { data, tasks } = board();
    const agent = withAgent(data, "Reis", minutesAgo(0));
    const assignee = propertyOf(data, "Assignee").id;
    tasks[3].values[assignee] = agent.id;
    tasks[8].values[assignee] = agent.id;
    const { ring } = await draw(data, "card");
    await expect.element(page.getByTestId("listening-agent")).toBeVisible();

    /* The stream's ping moved the lease, and a report rang a read. */
    agent.listeningAt = new Date(Date.now() + 1000).toISOString();
    ring();
    await settle();
    expect(drawn).toEqual([]);
    await expect.element(page.getByTestId("listening-agent")).toBeVisible();

    agent.name = "Reis the builder";
    ring();
    await expect.element(page.getByLabelText(/Reis the builder/).first()).toBeInTheDocument();
    await settle();
    expect(drawn).toContain(tasks[3].id);
    expect(drawn).toContain(tasks[8].id);
  });

  test("a read that only moved a lease draws no row", async () => {
    const { data } = board(true);
    const agent = withAgent(data, "Reis", minutesAgo(0));
    const { ring } = await draw(data, "list-row");

    agent.listeningAt = new Date(Date.now() + 1000).toISOString();
    ring();
    await settle();
    expect(drawn).toEqual([]);
  });

  test("renaming a parent draws it and its parts' cards again, and no other card", async () => {
    const { data, tasks } = board();
    const [epic, one, two] = [tasks[100], tasks[5], tasks[6]];
    one.parentId = epic.id;
    two.parentId = epic.id;
    const { ring } = await draw(data, "card");
    await expect.element(page.getByText("Card number 101", { exact: true }).nth(1)).toBeVisible();
    await settle();
    drawn.length = 0;

    epic.title = "The parent, renamed";
    ring();
    await expect
      .element(page.getByTestId("card-parent").filter({ hasText: "The parent, renamed" }).first())
      .toBeVisible();
    await settle();
    expect(new Set(drawn)).toEqual(new Set([epic.id, one.id, two.id]));
  });

  test("a pick draws the card it picks, once anything is picked", async () => {
    const { data, tasks } = board();
    await draw(data, "card");
    const check = (title: string) =>
      page.getByTestId("card").filter({ hasText: title }).first().getByTestId("card-pick");

    /* The first pick stands the check up on every card, so every card draws. */
    await userEvent.click(check("Card number 1"), { force: true });
    await settle();
    expect(new Set(drawn).size).toBe(200);

    drawn.length = 0;
    await userEvent.click(check("Card number 3"), { force: true });
    await settle();
    expect(new Set(drawn)).toEqual(new Set([tasks[2].id]));
  });

  test("the board is one tab stop, and the arrow keys still walk it", async () => {
    const { data } = board();
    await draw(data, "card");

    expect(document.querySelectorAll('[data-testid="card"][tabindex="0"]')).toHaveLength(1);
    const card = (title: string) =>
      page
        .getByTestId("card")
        .filter({ hasText: new RegExp(`^.*${title}$`) })
        .first();
    (card("Card number 1").element() as HTMLElement).focus();
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(card("Card number 3")).toHaveFocus();
    await userEvent.keyboard("{ArrowRight}");
    await expect.element(card("Card number 4")).toHaveFocus();
    expect(document.querySelectorAll('[data-testid="card"][tabindex="0"]')).toHaveLength(1);
    expect(document.querySelector('[data-testid="card"][tabindex="0"]')?.textContent).toContain(
      "Card number 4",
    );

    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByTestId("task-panel")).toBeVisible();
  });

  test("moving the cursor draws the card it leaves and the card it reaches", async () => {
    const { data, tasks } = board();
    await draw(data, "card");
    const card = (title: string) =>
      page
        .getByTestId("card")
        .filter({ hasText: new RegExp(`^.*${title}$`) })
        .first();
    (card("Card number 1").element() as HTMLElement).focus();
    await settle();
    drawn.length = 0;

    await userEvent.keyboard("{ArrowDown}");
    await expect.element(card("Card number 3")).toHaveFocus();
    await settle();
    expect(new Set(drawn)).toEqual(new Set([tasks[0].id, tasks[2].id]));

    drawn.length = 0;
    await userEvent.keyboard("{ArrowRight}");
    await expect.element(card("Card number 4")).toHaveFocus();
    await settle();
    expect(new Set(drawn)).toEqual(new Set([tasks[2].id, tasks[3].id]));
  });

  test("opening a task draws no card but the one marked open", async () => {
    const { data, tasks } = board();
    await draw(data, "card");
    const card = page
      .getByTestId("card")
      .filter({ hasText: /^.*Card number 5$/ })
      .first();
    (card.element() as HTMLElement).focus();
    await settle();
    drawn.length = 0;

    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByTestId("task-panel")).toBeVisible();
    await settle();
    expect(new Set(drawn)).toEqual(new Set([tasks[4].id]));
  });

  test("moving the column width slider and letting it go draws no card", async () => {
    const { data } = board();
    await draw(data, "card");
    await page.getByTestId("card-button").click();
    const slider = page.getByRole("slider", { name: "Column width" });
    await expect.element(slider).toBeVisible();
    await settle();
    drawn.length = 0;

    const el = slider.element() as HTMLInputElement;
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    for (const value of [280, 288, 296, 304, 336]) {
      set.call(el, String(value));
      el.dispatchEvent(new Event("input", { bubbles: true }));
      await new Promise((done) => requestAnimationFrame(done));
    }
    el.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
    expect(page.getByTestId("column").first().element().getBoundingClientRect().width).toBe(336);
    // The drawer's sample card is no card of the board, and may draw for the write.
    const ids = new Set(data.tasks.map((t) => t.id));
    expect(drawn.filter((id) => ids.has(id))).toEqual([]);
  });
});

/** How many columns a board draws that hold cards. */
const columnsDrawn = () => document.querySelectorAll('[data-testid="column"]').length;

describe("the columns of a board inside the sidebar", () => {
  test("a value written on one task draws each column once, and hands the sidebar nothing", async () => {
    const { data, tasks } = board();
    await draw(data, "card", inSidebar(data, 60_000));
    const priority = propertyOf(data, "Priority");
    canvas.draws = 0;
    sidebarDraws.n = 0;

    await held.actions!.setValue(tasks[7].id, priority.id, optionOf(data, "Priority", "High"));
    await settle();
    expect(new Set(drawn)).toEqual(new Set([tasks[7].id]));
    expect(canvas.draws).toBe(columnsDrawn());
    expect(sidebarDraws.n).toBe(0);
  });

  test("while an agent works and nothing changes, the sidebar's clock draws no column", async () => {
    const { data, tasks } = board();
    const agent = withAgent(data, "Reis", minutesAgo(0));
    withRun(data, tasks[3], agent);
    await draw(data, "card", inSidebar(data, 150));
    canvas.draws = 0;
    sidebarDraws.n = 0;

    /* Several looks of the clock. */
    await new Promise((done) => setTimeout(done, 700));
    expect(sidebarDraws.n).toBeGreaterThan(0);
    expect(canvas.draws).toBe(0);
    expect(drawn).toEqual([]);
  });

  test("the sidebar's waiting count follows the board's in the same read", async () => {
    const { data, tasks } = board();
    const agent = withAgent(data, "Reis", minutesAgo(0));
    /* The sidebar reads its projects again on every ring, the board's own
       too. Here that read never answers, so a count of 1 can only be the
       board's. Asserting that no read went out raced its burst wait. */
    const never = new Promise<void>(() => {});
    const { ring } = await draw(data, "card", inSidebar(data, 60_000), (sent) =>
      sent.path === "/api/home/projects" ? never : undefined,
    );
    await expect.element(page.getByTestId("waiting-count")).not.toBeInTheDocument();
    expect(sidebarDraws.waiting.at(-1)).toBe(0);

    withRun(data, tasks[5], agent, { status: "waiting", step: "Which one?" });
    ring(tasks[5].id);
    await expect.element(page.getByTestId("waiting-count")).toHaveTextContent("1 for you");
    /* The board hands it over in its own effect. Not timed: a 50 ms bound
       failed under a full run's load while the count was right. */
    await expect.poll(() => sidebarDraws.waiting.at(-1)).toBe(1);
  });
});

describe("making and deleting a task", () => {
  test("creating a task draws the new card and no other", async () => {
    const { data } = board();
    await draw(data, "card");
    const status = propertyOf(data, "Status");

    const made = await held.actions!.createTask({
      title: "A fresh one",
      values: { [status.id]: optionOf(data, "Status", "Todo") },
    });
    await expect.element(page.getByText("A fresh one")).toBeVisible();
    await settle();
    expect(new Set(drawn)).toEqual(new Set([made!.id]));
  });

  test("deleting a task no Tasks value names draws no other card", async () => {
    const { data, tasks } = board();
    await draw(data, "card");
    const gone = tasks[9];
    data.tasks = data.tasks.filter((t) => t.id !== gone.id);

    await held.actions!.deleteTask(gone.id);
    await expect.element(page.getByText("Card number 10", { exact: true })).not.toBeInTheDocument();
    await settle();
    expect(drawn).toEqual([]);
  });
});

/** A Tasks property, drawn at the foot of every card. */
function withLinks(data: BoardData) {
  const dup = {
    id: "00000000-0000-4000-8000-0000000000dd",
    name: "Duplicate of",
    type: "relation" as const,
    position: "z0000000",
    config: {},
    options: [],
  };
  data.properties.push(dup);
  data.cardView = {
    rows: { ...data.cardView!.rows, [dup.id]: { place: "footerR", mode: "text" } },
  };
  return dup;
}

describe("a Tasks value on a board of two hundred cards", () => {
  const cardOf = (title: string) =>
    page
      .getByTestId("card")
      .filter({ has: page.getByText(title, { exact: true }) })
      .first();
  /* A chip may join a key with a hyphen that does not break. */
  const keyed = (key: string) => new RegExp(key.replace("-", "."));

  test("names a task made after the board was drawn, and the other side names it back", async () => {
    const { data, tasks } = board();
    const dup = withLinks(data);
    const { ring } = await draw(data, "card");

    const made = await held.actions!.createTask({ title: "Made just now" });
    await expect.element(cardOf("Made just now")).toBeVisible();
    await settle();
    expect(new Set(drawn)).toEqual(new Set([made!.id]));

    await held.actions!.setValue(tasks[0].id, dup.id, [made!.id]);
    await expect
      .poll(() => cardOf("Card number 1").element().textContent)
      .toMatch(keyed(made!.key));

    /* The server writes the other side, and the next read carries it. */
    data.tasks.find((t) => t.id === made!.id)!.values[dup.id] = [tasks[0].id];
    data.tasks.find((t) => t.id === tasks[0].id)!.values[dup.id] = [made!.id];
    ring();
    await expect
      .poll(() => cardOf("Made just now").element().textContent)
      .toMatch(keyed(tasks[0].key));
  });

  test("a renamed project key reads on every card and in every Tasks value", async () => {
    const { data, tasks } = board();
    const dup = withLinks(data);
    tasks[0].values[dup.id] = [tasks[1].id];
    const { ring } = await draw(data, "card");
    await expect
      .poll(() => cardOf("Card number 1").element().textContent)
      .toMatch(keyed(tasks[1].key));

    data.project.key = "MART";
    for (const task of data.tasks) task.key = `MART-${task.number}`;
    ring();
    await expect
      .poll(() => cardOf("Card number 1").element().textContent)
      .toMatch(/MART.1.*MART.2/);
    await settle();
    expect(new Set(drawn).size).toBe(200);
    expect(document.querySelectorAll('[data-testid="card"]').length).toBe(200);
    for (const card of document.querySelectorAll('[data-testid="card"]'))
      expect(card.textContent).toMatch(/MART.\d+/);
  });
});

describe("on a list of two hundred rows", () => {
  test("a value written on one task draws only that row, and an empty read none", async () => {
    const { data, tasks } = board(true);
    const { ring } = await draw(data, "list-row");
    const priority = propertyOf(data, "Priority");

    await held.actions!.setValue(tasks[11].id, priority.id, optionOf(data, "Priority", "Low"));
    await settle();
    expect(new Set(drawn)).toEqual(new Set([tasks[11].id]));

    /* The server holds what was written, so reading it back changes nothing. */
    tasks[11].values[priority.id] = optionOf(data, "Priority", "Low");
    drawn.length = 0;
    ring();
    await settle();
    expect(drawn).toEqual([]);
  });

  test("moving the cursor draws the row it leaves and the row it reaches, and opening draws one", async () => {
    const { data, tasks } = board(true);
    await draw(data, "list-row");
    const row = (title: string) =>
      page
        .getByTestId("list-row")
        .filter({ has: page.getByTestId("list-row-title").getByText(title, { exact: true }) })
        .first();
    (row("Card number 1").element() as HTMLElement).focus();
    await settle();
    drawn.length = 0;

    await userEvent.keyboard("{ArrowDown}");
    await expect.element(row("Card number 2")).toHaveFocus();
    await settle();
    expect(new Set(drawn)).toEqual(new Set([tasks[0].id, tasks[1].id]));

    drawn.length = 0;
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByTestId("task-panel")).toBeVisible();
    await settle();
    expect(new Set(drawn)).toEqual(new Set([tasks[1].id]));
  });

  test("a press on a cell draws only its row, and a pick in its box only that row", async () => {
    const { data, tasks } = board(true);
    await draw(data, "list-row");
    const row = page
      .getByTestId("list-row")
      .filter({
        has: page.getByTestId("list-row-title").getByText("Card number 3", { exact: true }),
      })
      .first();
    (row.element() as HTMLElement).focus();
    await settle();
    drawn.length = 0;

    await row.getByRole("button", { name: /^Priority of / }).click();
    await expect.element(page.getByTestId("cell-box")).toBeVisible();
    await settle();
    expect(new Set(drawn)).toEqual(new Set([tasks[2].id]));

    drawn.length = 0;
    await page.getByTestId("cell-box").getByRole("option", { name: /Low/ }).click();
    await expect.element(page.getByTestId("cell-box")).not.toBeInTheDocument();
    await settle();
    expect(new Set(drawn)).toEqual(new Set([tasks[2].id]));
  });

  test("a column's edge held and moved draws no row for each move", async () => {
    const { data } = board(true);
    await draw(data, "list-row");
    const edge = page
      .getByTestId("list-head-slot")
      .filter({ has: page.getByRole("button", { name: "Order by Priority" }) })
      .getByTestId("list-head-edge");
    const r = (edge.element() as HTMLElement).getBoundingClientRect();
    const from = { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    drawn.length = 0;

    /* Some twenty-five moves. The first one sizes every column in pixels,
       which a row reads once; the rest move only the grid's template. */
    const most = () => Math.max(0, ...Object.values(countBy(drawn)));
    await commands.hold(from, { x: from.x + 200, y: from.y });
    expect(most()).toBeLessThanOrEqual(1);
    await commands.letGo();
    await settle();
    expect(most()).toBeLessThanOrEqual(2);
  });
});

/** Every task Urgent, and every view filtered to Urgent, so the composer has
    something to seed and to say. */
function underFilter(data: BoardData, tasks: TaskDTO[]) {
  const priority = propertyOf(data, "Priority");
  const urgent = optionOf(data, "Priority", "Urgent");
  for (const task of tasks) task.values[priority.id] = urgent;
  for (const view of data.views) {
    view.filters = { rules: [{ propertyId: priority.id, op: "is", values: [urgent] }] };
  }
}

/* The composer holds its own words, so a key typed in it draws the box and
   nothing beside it: no card, no row, and not the column or list around them. */
describe("typing a new task", () => {
  test("on a board draws no card, and the box still says what it will seed", async () => {
    const { data, tasks } = board();
    underFilter(data, tasks);
    await draw(data, "card");

    await page.getByRole("button", { name: "Add a task to the top of Todo" }).first().click();
    const box = page.getByPlaceholder("What needs doing?");
    await expect.element(box).toHaveFocus();
    await expect.element(page.getByText("sets Priority Urgent")).toBeVisible();
    await settle();
    drawn.length = 0;
    canvas.draws = 0;

    await userEvent.keyboard("A new task title");
    await expect.element(box).toHaveValue("A new task title");
    await settle();
    expect(drawn).toEqual([]);
    expect(canvas.draws).toBe(0);
    await expect.element(page.getByText("sets Priority Urgent")).toBeVisible();
  });

  test("in a list draws no row, and the box still says what it will seed", async () => {
    const { data, tasks } = board(true);
    underFilter(data, tasks);
    await draw(data, "list-row");

    await page.getByTestId("list-add").click();
    const box = page.getByPlaceholder("What needs doing?");
    await expect.element(box).toHaveFocus();
    await expect.element(page.getByText("sets Priority Urgent")).toBeVisible();
    await settle();
    drawn.length = 0;
    canvas.draws = 0;

    await userEvent.keyboard("A new task title");
    await expect.element(box).toHaveValue("A new task title");
    await settle();
    expect(drawn).toEqual([]);
    expect(canvas.draws).toBe(0);
    await expect.element(page.getByText("sets Priority Urgent")).toBeVisible();
  });
});
