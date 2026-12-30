import { optionOf as anOption, taskOf as aTask } from "@/test/dto";
import { byTestId, gone, says } from "@/test/locate";
import { afterEach, describe, expect, test } from "vitest";
import { commands, page, userEvent, type Locator } from "vitest/browser";
import type { BoardData } from "@/lib/types";
import {
  detailOf,
  ME,
  minutesAgo,
  newProject,
  optionOf,
  propertyOf,
  renderWithBoard,
  withPhases,
  withTask,
  withAgent,
  withPerson,
  withRun,
  type Answer,
  type Sent,
} from "@/test/board";
import { seen } from "@/test/shots";
import { BoardShell } from "./BoardApp";

/*
 * What the board draws, at a desk, on a phone and on a small tablet, and what
 * a press or a key sends. Each test here was a test of `e2e/board.spec.ts`,
 * and its name is the name it had there. The drags of a card between columns
 * stayed there, because the drop target and the key are two decisions, and
 * so did the reloads that have to find what the server kept.
 */

const LENS = /^\/api\/views\/[0-9a-f-]+\/lens$/;
const VIEW = /^\/api\/views\/[0-9a-f-]+$/;
const TASKS = /^\/api\/projects\/[0-9a-f-]+\/tasks$/;
const OPTIONS = /^\/api\/properties\/[0-9a-f-]+\/options$/;
const ARCHIVE = /^\/api\/projects\/[0-9a-f-]+\/archive$/;

const MADE_OPTION = "00000000-0000-4000-8000-888888888888";

/* The e2e suite registered and made a project called `unique("Pocket")`. */
const LONG_PROJECT = "Pocket-mgh8k2xq-a1b2";

/**
 * The server, as far as the board reads it: a task made is answered and then
 * opens, a task asked for is the one on the board, a column made comes back
 * as an option, and an archive takes the tasks off the board it answers.
 */
function serving(data: BoardData): Answer {
  /* The server's own copy: the store was handed `data`, and a change made to
     it in place would be a change nobody wrote. */
  let server: BoardData = structuredClone(data);
  let made = 900;
  return ({ method, path, body }) => {
    if (method === "GET" && path.endsWith("/board")) return { body: server };
    if (method === "POST" && TASKS.test(path)) {
      const sent = body as { title: string; values: Record<string, string> };
      made += 1;
      const task = aTask({
        id: `00000000-0000-4000-8000-000000000${made}`,
        number: made,
        key: `${data.project.key}-${made}`,
        title: sent.title,
        position: "a0000000",
        createdAt: "2026-10-08T10:00:00.000Z",
        updatedAt: "2026-10-08T10:00:00.000Z",
        values: sent.values ?? {},
      });
      server = { ...server, tasks: [task, ...server.tasks] };
      return { body: { task } };
    }
    const asked = /^\/api\/tasks\/([0-9a-f-]+)$/.exec(path);
    if (method === "GET" && asked) {
      const task = server.tasks.find((t) => t.id === asked[1]);
      if (task) return { body: { task: detailOf(task) } };
    }
    if (method === "POST" && OPTIONS.test(path)) {
      const { name } = body as { name: string };
      return {
        body: {
          option: anOption({ id: MADE_OPTION, name, color: "#6b7280", position: "z0000000" }),
        },
      };
    }
    if (method === "POST" && ARCHIVE.test(path)) {
      const { taskIds } = body as { taskIds: string[] };
      server = { ...server, tasks: server.tasks.filter((t) => !taskIds.includes(t.id)) };
      return { body: { archived: taskIds.length } };
    }
  };
}

function draw(data: BoardData, options: Parameters<typeof renderWithBoard>[3] = {}) {
  return renderWithBoard(<BoardShell initialTask={null} />, data, serving(data), options);
}

const card = (title: string) => byTestId("card").filter({ hasText: title });
const column = (name: string) =>
  byTestId("column").filter({
    has: byTestId("column-name").filter({ hasText: new RegExp(`^${name}$`, "i") }),
  });
const columnPill = (name: string) => page.getByRole("button", { name: `Show the column ${name}` });

const box = (locator: Locator) => locator.element().getBoundingClientRect();
const html = (locator: Locator) => locator.element() as HTMLElement;
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The titles of one column's cards, top to bottom. */
const columnOrder = (name: string) =>
  column(name)
    .getByTestId("card-title")
    .elements()
    .map((el) => el.textContent?.trim() ?? "");

/** The words of every match, left to right or top to bottom. */
const texts = (locator: Locator) => locator.elements().map((el) => el.textContent?.trim() ?? "");

/** How far the page can be pushed sideways. A phone has nowhere to push it. */
function overflow(): number {
  const doc = document.documentElement;
  return Math.max(doc.scrollWidth - doc.clientWidth, 0);
}

/** How far the board can be pushed sideways. */
const sideways = () => {
  const el = html(byTestId("board-canvas"));
  return el.scrollWidth - el.clientWidth;
};

/**
 * How far anything on the board's top bar reaches past the bar's own padding.
 * The shell hides its overflow, so a bar that is too long is clipped in
 * silence and `overflow()` cannot see it. The e2e helper `pastTheBar`.
 */
function pastTheBar(): number {
  const bar = document.querySelector('[data-testid="top-bar"]')!;
  const style = getComputedStyle(bar);
  const at = bar.getBoundingClientRect();
  const left = at.left + parseFloat(style.paddingLeft);
  const right = at.right - parseFloat(style.paddingRight);
  let past = 0;
  for (const el of bar.querySelectorAll("*")) {
    const one = el.getBoundingClientRect();
    if (one.width <= 0) continue;
    past = Math.max(past, one.right - right, left - one.left);
  }
  return Math.max(Math.round(past), 0);
}

/** A finger needs 24 px each way, whatever a mouse would settle for. */
async function forAFinger(targets: Locator, count: number) {
  await expect.poll(() => targets.elements().length).toBe(count);
  for (const target of targets.elements()) {
    const label = target.getAttribute("aria-label");
    const at = target.getBoundingClientRect();
    expect(at.width, `${label} is ${at.width} px wide`).toBeGreaterThanOrEqual(24);
    expect(at.height, `${label} is ${at.height} px tall`).toBeGreaterThanOrEqual(24);
  }
}

/**
 * The whole of the name is drawn. A box narrower than its text draws an
 * ellipsis and keeps the text, so only the two widths say so.
 */
function whole(name: Locator) {
  const el = name.element();
  expect(el.scrollWidth, `"${el.textContent}" is cut off`).toBeLessThanOrEqual(el.clientWidth);
}

/** The element's words hold `text`. `toHaveTextContent` asks for all of them. */

const searchWidth = () => Math.round(box(byTestId("search-button")).width);

/** Waits until `count` requests of one kind have gone out. */
async function wrote(sent: () => Sent[], count: number) {
  await expect.poll(() => sent().length).toBe(count);
}

/** The e2e helper `sortBoard`: the button, the row, and Escape. */
async function sortBoard(sent: () => Sent[], columnName: string) {
  const before = sent().length;
  await byTestId("sort-button").click();
  await byTestId("sort-menu").getByRole("option", { name: columnName }).click();
  await wrote(sent, before + 1);
  await userEvent.keyboard("{Escape}");
  await gone(byTestId("sort-menu"));
}

/**
 * Three cards in Todo and one in Backlog, put on in an order that is not the
 * order any priority puts them in.
 */
function aPricedBoard(data: BoardData) {
  withTask(data, "Aardvark", { Status: "Todo", Priority: "Low" });
  withTask(data, "Beetle", { Status: "Todo", Priority: "Urgent" });
  withTask(data, "Cricket", { Status: "Todo" });
  withTask(data, "Dingo", { Status: "Backlog", Priority: "High" });
}

/** One card in each of the first three columns, and two columns left empty. */
function aColumnEach(data: BoardData) {
  withTask(data, "Aardvark", { Status: "Backlog" });
  withTask(data, "Beetle", { Status: "Todo" });
  withTask(data, "Cricket", { Status: "In Progress" });
}

/* A test that draws at another width puts the desk back for the next one. */
afterEach(async () => {
  await page.viewport(1440, 900);
});

describe("Ushabti board", () => {
  test("a full column scrolls and its cards keep their height", async () => {
    const data = newProject();
    for (let i = 1; i <= 14; i += 1) withTask(data, `Overflow card ${i}`, { Status: "Backlog" });
    await draw(data);

    const body = column("Backlog").getByTestId("column-body");
    await expect.element(body).toBeVisible();
    // The body scrolls. A card clips its own overflow, so a flex column would
    // sooner squash every card to nothing than let this happen.
    expect(body.element().scrollHeight).toBeGreaterThan(body.element().clientHeight);
    expect(box(column("Backlog").getByTestId("card").first()).height).toBeGreaterThan(40);
  });

  test("n opens a composer in the column the cursor is in", async () => {
    const data = newProject();
    withTask(data, "Where the cursor is", { Status: "In Progress" });
    const first = await draw(data);

    // The cursor is on a card in In Progress, so that is where n adds.
    html(card("Where the cursor is")).focus();
    await userEvent.keyboard("n");
    const input = page.getByPlaceholder("What needs doing?");
    await expect.element(input).toHaveFocus();
    await expect.element(column("In Progress").getByPlaceholder("What needs doing?")).toBeVisible();
    await input.fill("Made with n");
    await userEvent.keyboard("{Enter}");
    await wrote(() => first.sent("POST", TASKS), 1);
    const values = (first.sent("POST", TASKS)[0].body as { values: Record<string, string> }).values;
    expect(values[propertyOf(data, "Status").id]).toBe(optionOf(data, "Status", "In Progress"));
    await expect.element(column("In Progress").getByText("Made with n")).toBeVisible();

    // In a field, n is a letter. The panel opened on the new task; its title
    // takes the key, and no composer appears.
    const title = byTestId("task-panel").getByRole("textbox").first();
    await expect.element(title).toBeVisible();
    html(title).focus();
    await userEvent.keyboard("n");
    await gone(page.getByPlaceholder("What needs doing?"));
    await first.screen.unmount();

    // Nothing focused: the cursor rests on the top card of the first column
    // that has one, and n follows it there. The next page reads what was made.
    withTask(data, "Made with n", { Status: "In Progress" });
    await draw(data);
    await expect.element(card("Made with n")).toBeVisible();
    await userEvent.keyboard("n");
    await expect.element(column("In Progress").getByPlaceholder("What needs doing?")).toBeVisible();
  });

  /* The order on screen moves at once; what keeps it is the server's rank,
     which the write names by the pill it landed on. */
  test("a pill is dragged along the strip, and the order keeps", async () => {
    const data = withPhases(newProject());
    const { sent } = await draw(data);
    const pills = byTestId("view-pill");
    const order = () => texts(pills).map((t) => t.toUpperCase());

    expect(order()).toEqual(["BOARD", "PHASES"]);

    const pill = (name: string) => pills.filter({ hasText: name });
    const from = box(pill("Phases"));
    const to = box(pill("Board"));
    await commands.drag(
      { x: from.x + from.width / 2, y: from.y + from.height / 2 },
      { x: to.x + to.width / 2, y: to.y + to.height / 2 },
    );
    await wrote(() => sent("PATCH", VIEW), 1);
    expect(order()).toEqual(["PHASES", "BOARD"]);
    // Phases went first, so it landed after nothing.
    expect(sent("PATCH", VIEW)[0].path).toBe(`/api/views/${data.views[1].id}`);
    expect(sent("PATCH", VIEW)[0].body).toEqual({ afterId: null });

    // A drag is not a click: the board still shows the view it was on, which
    // is the one with the Status columns and not the Phase ones.
    await expect.element(column("Backlog")).toBeVisible();
  });

  test("a link with ?view= opens that view over the remembered one", async () => {
    const data = withPhases(newProject());
    const [main, phases] = data.views;
    window.localStorage.setItem(`ushabti:view:${data.project.id}`, phases.id);
    window.history.replaceState(null, "", `?view=${main.id}`);
    await draw(data, { keepStorage: true });

    const pills = byTestId("view-pill");
    await expect
      .element(pills.filter({ hasText: "Board" }))
      .toHaveAttribute("aria-current", "true");
    await expect.element(column("Backlog")).toBeVisible();
    // Landing on a link is not a pick, so the browser still remembers its own.
    expect(window.localStorage.getItem(`ushabti:view:${data.project.id}`)).toBe(phases.id);
  });

  test("a link to a view this project lacks opens the remembered one", async () => {
    const data = withPhases(newProject());
    const phases = data.views[1];
    window.localStorage.setItem(`ushabti:view:${data.project.id}`, phases.id);
    window.history.replaceState(null, "", "?view=00000000-0000-4000-8000-000000000000");
    await draw(data, { keepStorage: true });

    await expect
      .element(byTestId("view-pill").filter({ hasText: "Phases" }))
      .toHaveAttribute("aria-current", "true");
  });

  test("a pick after landing on a link rewrites the address, so a reload keeps it", async () => {
    const data = withPhases(newProject());
    const [main, phases] = data.views;
    window.history.replaceState(null, "", `?view=${phases.id}`);
    const first = await draw(data);
    const pill = (name: string) => byTestId("view-pill").filter({ hasText: name });
    await expect.element(pill("Phases")).toHaveAttribute("aria-current", "true");

    /* Under a loaded machine the first click can land before the strip answers
       it, so press again only while the pick has not taken. */
    await expect
      .poll(async () => {
        const on = pill("Board").element().getAttribute("aria-current") === "true";
        if (!on) await pill("Board").click();
        return on;
      })
      .toBe(true);
    expect(new URL(window.location.href).searchParams.get("view")).toBe(main.id);

    await first.screen.unmount();
    await draw(data, { keepStorage: true });
    await expect.element(pill("Board")).toHaveAttribute("aria-current", "true");
  });

  /* The copy moved into the open view's menu; `ViewMenu.test.tsx` holds it. */
  test("only the open pill carries a menu", async () => {
    const data = withPhases(newProject());
    await draw(data);
    const pill = (name: string) => byTestId("view-pill").filter({ hasText: name });

    await pill("Phases").click();
    await expect.element(pill("Phases")).toHaveAttribute("aria-current", "true");
    expect(page.getByRole("button", { name: /^More for / }).elements()).toHaveLength(1);
    await expect.element(page.getByRole("button", { name: "More for Phases" })).toBeInTheDocument();
  });

  /* Was "a column folds to a strip, takes a card, and opens again". The drop
     onto the strip is a drag across columns, so it stayed end to end. */
  test("a column folds to a strip, and opens again", async () => {
    const data = newProject();
    withTask(data, "Fold me across", { Status: "Todo" });
    const first = await draw(data);

    const shipped = column("Done");
    const open = page.getByRole("button", { name: "Open the column Done" });

    await page.getByRole("button", { name: "Fold the column Done" }).click();
    await expect.element(open).toBeVisible();
    await expect.element(shipped.getByTestId("column-name")).toHaveTextContent("Done");
    await expect.element(shipped.getByTestId("column-count")).toHaveTextContent("0");

    // Giving the width back is the whole point of the fold.
    expect(box(shipped).width).toBeLessThan(80);

    // The fold is this browser's, and the next board it draws keeps it.
    await first.screen.unmount();
    const second = await draw(data, { keepStorage: true });
    await expect.element(open).toBeVisible();

    await open.click();
    await expect.element(shipped.getByRole("button", { name: "Add a task to Done" })).toBeVisible();

    /* A fold gives width back, and a phone has none to give: it draws one
       column, whole, and the strip above names the rest. So there is no way
       to fold one down there — and the fold this browser wrote is ignored
       rather than cleared, so the wider window gets it back. */
    await page.getByRole("button", { name: "Fold the column Done" }).click();
    await expect.element(open).toBeVisible();

    await page.viewport(390, 780);
    await expect.poll(() => byTestId("column").elements().length).toBe(1);
    await gone(column("Todo"));
    await gone(page.getByRole("button", { name: /^Fold the column / }));
    await expect.poll(() => byTestId("column-pill").elements().length).toBe(6);

    await page.viewport(1440, 900);
    await expect.element(open).toBeVisible();
    await gone(byTestId("column-pill"));

    // Nothing about the fold reached the project.
    expect(second.sent().filter((r) => r.method !== "GET")).toEqual([]);
    await second.screen.unmount();
    window.localStorage.clear();
    await draw(data);
    await expect
      .element(column("Done").getByRole("button", { name: "Add a task to Done" }))
      .toBeVisible();
  });

  /* The reload there read the option back; here the write that makes it is
     counted, and what the server keeps is the options route's to answer. */
  test("add a column, which is a new option on the grouping property", async () => {
    const data = newProject();
    const { sent } = await draw(data);

    await page.getByRole("button", { name: "New column" }).click();
    await page.getByPlaceholder("Column name").fill("Blocked");
    await page.getByRole("button", { name: "Add column" }).click();

    await wrote(() => sent("POST", OPTIONS), 1);
    expect(sent("POST", OPTIONS)[0].path).toBe(
      `/api/properties/${propertyOf(data, "Status").id}/options`,
    );
    expect(sent("POST", OPTIONS)[0].body).toMatchObject({ name: "Blocked" });
    await expect.element(column("Blocked")).toBeVisible();
  });
});

describe("Ordering a board", () => {
  test("names each way of an order by what the column holds", async () => {
    const data = newProject();
    const { sent } = await draw(data);
    const lens = () => sent("PUT", LENS);

    const menu = byTestId("sort-menu");
    const chip = byTestId("sort-chip");
    const press = async (name: string) => {
      const before = lens().length;
      await menu.getByRole("option", { name }).click();
      await wrote(lens, before + 1);
    };

    await byTestId("sort-button").click();

    // A select runs in the order its options were put in, not small to large.
    await press("Priority");
    await says(menu.getByRole("option", { name: "Priority" }), "Option order");
    await says(chip, "Sorted by Priority, option order");

    await press("Priority");
    await says(menu.getByRole("option", { name: "Priority" }), "Reverse order");
    await says(chip, "Sorted by Priority, reverse order");

    await press("Title");
    await says(menu.getByRole("option", { name: "Title" }), "A→Z");
    await says(chip, "Sorted by Title, A→Z");

    await press("Due");
    await says(menu.getByRole("option", { name: "Due" }), "Earliest first");
    await says(chip, "Sorted by Due, earliest first");
  });

  test("the chip's body opens the Sort panel, as a rule's body opens its editor", async () => {
    const data = newProject();
    const { sent } = await draw(data);

    await sortBoard(() => sent("PUT", LENS), "Priority");
    await gone(byTestId("sort-menu"));

    const body = byTestId("sort-chip-open");
    await expect.element(body).toHaveAttribute("title", "Change the order");
    await body.click();
    await expect.element(byTestId("sort-menu")).toBeVisible();
    await expect.element(byTestId("sort-button")).toHaveAttribute("aria-expanded", "true");
  });

  test("a list is ordered by its headings, so it has no button", async () => {
    const data = newProject();
    withTask(data, "Only one", { Status: "Todo" });
    data.views.push({
      ...data.views[0],
      id: "00000000-0000-4000-8000-777777777777",
      name: "Rows",
      kind: "list",
      position: "z0000000",
      isDefault: false,
    });
    await draw(data);

    await expect.element(byTestId("sort-button")).toBeVisible();
    await byTestId("view-pill").filter({ hasText: "Rows" }).click();
    await expect.element(byTestId("list-view")).toBeVisible();
    await gone(byTestId("sort-button"));
  });
});

/* The button reaches a phone, so its panel has to fit on one. */
describe("Ordering a board on a phone", () => {
  test("the button is in the strip and its panel fits the screen", async () => {
    await page.viewport(390, 780);
    const data = newProject();
    aPricedBoard(data);
    const { sent } = await draw(data);

    await expect.element(byTestId("sort-button")).toBeVisible();
    // Nothing in the view strip is pushed off the side of the screen.
    for (const testid of ["sort-button", "filter-button", "task-count"]) {
      const at = box(byTestId(testid));
      expect(at.x + at.width, testid).toBeLessThanOrEqual(390);
    }

    await sortBoard(() => sent("PUT", LENS), "Priority");
    /* A phone draws one column, and the cards that were ordered are in Todo. */
    await columnPill("Todo").click();
    await expect.element(column("Todo")).toBeVisible();
    expect(columnOrder("Todo")).toEqual(["Beetle", "Aardvark", "Cricket"]);
    await expect.element(byTestId("sort-chip")).toBeVisible();
  });

  /*
   * The mark is all that names the project down here, so nothing in the bar
   * may squash it, and nothing may push the bar off the side.
   */
  test("the top bar fits, and the mark keeps its width", async () => {
    await page.viewport(390, 780);
    const data = newProject();
    data.project.name = LONG_PROJECT;
    await draw(data);

    /* The ways off the board are in the menu under the picture, not here. */
    await expect.element(byTestId("search-button")).toBeVisible();
    await expect.element(page.getByTitle("Project settings")).not.toBeVisible();
    await expect.element(page.getByTitle("The tasks that are archived")).not.toBeVisible();
    expect(overflow()).toBe(0);
    expect(pastTheBar()).toBe(0);

    /* The mark wears the whole key, so it is as wide as the key and never
       narrower than it is tall. */
    const mark = box(byTestId("board-mark"));
    expect(mark.width).toBeGreaterThanOrEqual(18);
    expect(byTestId("board-mark").element().scrollWidth).toBeLessThanOrEqual(Math.ceil(mark.width));
    expect(mark.height).toBe(18);
  });
});

/*
 * A phone cannot draw two 272 px columns side by side, so from 560 px down it
 * draws one and names the rest in a strip above it. Three ways reach another
 * column — a pill, a swipe and the arrows — and they all write one word, which
 * is why the strip, the canvas and the cursor can never disagree. The swipe
 * needs a touch screen, so it stayed end to end.
 */
describe("A board on a phone", () => {
  test("draws one column, and the strip is the way to the others", async () => {
    await page.viewport(390, 780);
    const data = newProject();
    aColumnEach(data);
    withTask(data, "Pangolin", { Status: "Later" });
    const { sent } = await draw(data);

    // A phone opens on the first column, every time, when none is folded.
    await expect.poll(() => byTestId("column").elements().length).toBe(1);
    await expect.element(column("Later")).toBeVisible();
    await expect.element(card("Pangolin")).toBeVisible();
    await gone(card("Aardvark"));

    // Full width, and nowhere to push the board sideways.
    expect(box(byTestId("column")).width).toBeGreaterThan(340);
    expect(overflow()).toBe(0);
    expect(sideways()).toBe(0);

    // The strip names every column of the view and says what is in each.
    const pills = byTestId("column-pill");
    await forAFinger(pills, 6);
    expect(texts(pills.getByTestId("column-pill-name")).map((t) => t.toUpperCase())).toEqual([
      "LATER",
      "BACKLOG",
      "TODO",
      "IN PROGRESS",
      "READY",
      "DONE",
    ]);
    expect(texts(pills.getByTestId("column-pill-count"))).toEqual(["1", "1", "1", "1", "0", "0"]);

    // A pill is one way to another column.
    await columnPill("Todo").click();
    await expect.element(column("Todo")).toBeVisible();
    expect(byTestId("column").elements()).toHaveLength(1);
    await expect.element(card("Beetle")).toBeVisible();
    await gone(card("Aardvark"));
    expect(sideways()).toBe(0);

    // The arrows are another, through the cursor the board already has: the
    // card the cursor lands on is in the next column, so the board pages and
    // the focus follows it there.
    html(card("Beetle")).focus();
    await userEvent.keyboard("{ArrowRight}");
    await expect.element(column("In Progress")).toBeVisible();
    await expect.element(card("Cricket")).toHaveFocus();
    await userEvent.keyboard("{ArrowLeft}");
    await expect.element(column("Todo")).toBeVisible();
    await expect.element(card("Beetle")).toHaveFocus();

    // And `n` makes a task at the top of the column on screen.
    await userEvent.keyboard("n");
    await page.getByPlaceholder("What needs doing?").fill("Dingo");
    await userEvent.keyboard("{Enter}");
    await wrote(() => sent("POST", TASKS), 1);
    await expect.element(card("Dingo")).toBeVisible();
    await page.getByRole("button", { name: "Close task" }).click();
    await expect.poll(() => column("Todo").getByTestId("card").elements().length).toBe(2);
    expect(texts(pills.getByTestId("column-pill-count"))).toEqual(["1", "1", "2", "1", "0", "0"]);
  });

  test("opens on the first column that is not folded, and a pill still reaches it", async () => {
    await page.viewport(390, 780);
    const data = newProject();
    aColumnEach(data);
    withTask(data, "Pangolin", { Status: "Later" });
    /* A new project starts with Later folded, as `defaultViewConfig` says. */
    const later = propertyOf(data, "Status").options.find((o) => o.name === "Later")!;
    data.views[0].startFolded = [later.id];
    await draw(data);

    await expect.poll(() => byTestId("column").elements().length).toBe(1);
    await expect.element(column("Backlog")).toBeVisible();
    await expect.element(card("Aardvark")).toBeVisible();
    await gone(card("Pangolin"));

    /* The strip is the same strip: the folded column keeps its place, and a
       pill draws it whole. */
    const pills = byTestId("column-pill");
    expect(texts(pills.getByTestId("column-pill-name")).map((t) => t.toUpperCase())).toEqual([
      "LATER",
      "BACKLOG",
      "TODO",
      "IN PROGRESS",
      "READY",
      "DONE",
    ]);
    await columnPill("Later").click();
    await expect.element(column("Later")).toBeVisible();
    await expect.element(card("Pangolin")).toBeVisible();
  });

  test("opens on the first column when every column is folded", async () => {
    await page.viewport(390, 780);
    const data = newProject();
    aColumnEach(data);
    withTask(data, "Pangolin", { Status: "Later" });
    data.views[0].startFolded = propertyOf(data, "Status").options.map((o) => o.id);
    await draw(data);

    await expect.poll(() => byTestId("column").elements().length).toBe(1);
    await expect.element(column("Later")).toBeVisible();
    await expect.element(card("Pangolin")).toBeVisible();
  });

  test("a card moves by the panel, and the strip says where it went", async () => {
    await page.viewport(390, 780);
    const data = newProject();
    aColumnEach(data);
    const { sent } = await draw(data);

    await columnPill("Todo").click();

    /* Nothing down here drags. A column has no grip and no fold, and a card
       cannot be lifted — which is what leaves a sideways finger to the board. */
    await expect.element(card("Beetle")).toBeVisible();
    await gone(page.getByRole("button", { name: /^Reorder the column / }));
    await gone(page.getByRole("button", { name: /^Fold the column / }));
    html(card("Beetle")).focus();
    await userEvent.keyboard(" ");
    await pause(150);
    await gone(byTestId("card-overlay"));

    /* So the panel's own control is how a card changes column: it writes the
       one value a drop across a board writes. */
    await card("Beetle").click();
    const panel = byTestId("task-panel");
    await panel.getByRole("button", { name: "Status Todo" }).click();
    await panel.getByRole("option", { name: /^Ready/ }).click();
    const status = propertyOf(data, "Status").id;
    const values = () => sent().filter((r) => r.method !== "GET" && r.path.includes("/values/"));
    await wrote(values, 1);
    expect(values()[0].path).toContain(status);
    await page.getByRole("button", { name: "Close task" }).click();

    const counts = () => texts(byTestId("column-pill").getByTestId("column-pill-count"));
    await expect.poll(counts).toEqual(["0", "1", "0", "1", "1", "0"]);
    await gone(card("Beetle"));

    await columnPill("Ready").click();
    await expect.element(card("Beetle")).toBeVisible();
    expect(sideways()).toBe(0);
  });

  test("picks a card and archives it, with no hover to find the check", async () => {
    await page.viewport(390, 780);
    const data = newProject();
    aColumnEach(data);
    const { sent } = await draw(data);

    await columnPill("Todo").click();
    await card("Beetle").getByTestId("card-pick").click();
    await expect.element(byTestId("pick-bar")).toBeVisible();
    await expect.element(byTestId("pick-count")).toHaveTextContent("1 selected");
    expect(overflow()).toBe(0);

    await byTestId("pick-archive").click();
    await expect.element(byTestId("pick-confirm")).toHaveTextContent("Archive 1 task?");
    await byTestId("pick-archive-yes").click();
    await wrote(() => sent("POST", ARCHIVE), 1);
    await gone(card("Beetle"));
    await expect
      .poll(() => texts(byTestId("column-pill").getByTestId("column-pill-count")))
      .toEqual(["0", "1", "0", "1", "0", "0"]);
  });

  test("the strip scrolls to the column you are on, and fades where there is more", async () => {
    await page.viewport(390, 780);
    const data = newProject();
    aColumnEach(data);
    await draw(data);

    /* Six pills are wider than a phone, so the row pans — and the scrollbar
       is hidden, so the fade at the end is the only thing that says so. */
    const pills = byTestId("column-pills");
    await expect.element(pills).toBeVisible();
    const strip = () => html(pills);
    expect(strip().scrollWidth - strip().clientWidth).toBeGreaterThan(0);
    expect(getComputedStyle(strip()).maskImage).toContain("linear-gradient");

    /** One pill is drawn inside the strip that holds it, from end to end. */
    const inside = async (pill: Locator) => {
      await expect
        .poll(() => {
          const one = box(pill);
          const row = box(pills);
          return one.x >= row.x - 1 && one.x + one.width <= row.x + row.width + 1;
        })
        .toBe(true);
    };

    /* The filled pill is the whole point of the strip, so paging to the last
       column has to bring its pill with it. It used to sit two hundred pixels
       past the end of a strip that had not moved. */
    await columnPill("Done").click();
    await expect.element(column("Done")).toBeVisible();
    await inside(columnPill("Done"));

    /* The fade is now at the other end, because that is where the rest is. */
    expect(strip().scrollLeft).toBeGreaterThan(0);
    expect(getComputedStyle(strip()).maskImage).toContain("linear-gradient");

    /* And back the other way: the strip goes to the start with it. */
    await columnPill("Later").click();
    await expect.element(column("Later")).toBeVisible();
    await inside(columnPill("Later"));
    await expect.poll(() => strip().scrollLeft).toBe(0);
  });
});

/*
 * A small tablet, and a window as narrow as one. Both names used to go at
 * 560 px, where the bar still had 118 px of room. They go at 520 px now, and
 * the box that finds a task is what gives its width up first.
 */
describe("The top bar on a small tablet", () => {
  test("keeps the project name and the person's name", async () => {
    await page.viewport(560, 820);
    const data = newProject();
    /* A short name on purpose: this measures the room the bar has, not how
       long a name may be. */
    data.project.name = "Pocket";
    await draw(data);

    const crumb = byTestId("board-crumb");
    const person = byTestId("user-name");
    await expect.element(crumb).toBeVisible();
    await expect.element(person).toBeVisible();
    await expect.element(crumb).toHaveTextContent("Pocket");
    await expect.element(person).toHaveTextContent(ME.name);
    whole(crumb);
    whole(person);
    whole(byTestId("search-button").getByText("Find a task"));
    expect(overflow()).toBe(0);
    expect(pastTheBar()).toBe(0);

    /* The links are in the menu from here down, and in the bar one pixel
       wider, as they always were. */
    await expect.element(page.getByTitle("Project settings")).not.toBeVisible();
    await page.viewport(561, 820);
    await expect.element(page.getByTitle("Project settings")).toBeVisible();
    await expect.element(page.getByTitle("The tasks that are archived")).toBeVisible();
    expect(pastTheBar()).toBe(0);

    /* And gives them up on a phone, where there is no room for them. The name
       stays the board's heading for a screen reader, and takes no room. */
    await page.viewport(390, 820);
    await expect
      .poll(() => byTestId("board-crumb").element().getBoundingClientRect().width)
      .toBeLessThanOrEqual(1);
    expect(byTestId("board-crumb").element().tagName).toBe("H1");
    await expect.element(byTestId("user-name")).not.toBeVisible();
    expect(overflow()).toBe(0);
  });
});

/*
 * On a phone the ways off the board leave the bar, and the menu under the
 * picture draws them above the account's part, under the project's name.
 */
describe("The menu under the picture on a phone", () => {
  const menuButton = () => byTestId("user-menu");
  const items = () => texts(page.getByRole("menuitem"));

  test("leads to the project's pages, and the keys walk every item", async () => {
    await page.viewport(390, 780);
    const data = newProject();
    data.project.name = "Pocket";
    await draw(data);

    await menuButton().click();
    const menu = page.getByRole("menu");
    await expect.element(menu).toBeVisible();
    await expect.element(menu.getByRole("group", { name: "Pocket" })).toBeVisible();
    /* Releases are off, so the changelog is not found and nothing leads to it. */
    expect(items()).toEqual(["Archived", "Settings", "Account", "Sign out"]);
    const view = data.views[0].id;
    await expect
      .element(page.getByRole("menuitem", { name: "Settings" }))
      .toHaveAttribute("href", `/p/${data.project.id}/settings/properties?from=${view}`);
    await expect
      .element(page.getByRole("menuitem", { name: "Archived" }))
      .toHaveAttribute("href", `/p/${data.project.id}/archived`);
    expect(pastTheBar()).toBe(0);

    /* The first item takes the focus, and the keys walk all of them. */
    await expect.element(page.getByRole("menuitem", { name: "Archived" })).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(page.getByRole("menuitem", { name: "Settings" })).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(page.getByRole("menuitem", { name: "Account" })).toHaveFocus();
    await userEvent.keyboard("{End}");
    await expect.element(page.getByRole("menuitem", { name: "Sign out" })).toHaveFocus();
    await userEvent.keyboard("{Home}");
    await expect.element(page.getByRole("menuitem", { name: "Archived" })).toHaveFocus();
    await userEvent.keyboard("{ArrowUp}");
    await expect.element(page.getByRole("menuitem", { name: "Archived" })).toHaveFocus();

    /* Escape closes it and gives the focus back. */
    await userEvent.keyboard("{Escape}");
    await gone(page.getByRole("menu"));
    await expect.element(menuButton()).toHaveFocus();
  });

  test("leads to the changelog while releases are on", async () => {
    await page.viewport(390, 780);
    const data = newProject();
    data.project.releaseBy = propertyOf(data, "Status").id;
    await draw(data);

    await menuButton().click();
    await expect.element(page.getByRole("menu")).toBeVisible();
    expect(items()).toEqual(["Archived", "Changelog", "Settings", "Account", "Sign out"]);
    await expect
      .element(page.getByRole("menuitem", { name: "Changelog" }))
      .toHaveAttribute("href", `/p/${data.project.id}/changelog`);
  });

  test("is the account's menu alone above a phone", async () => {
    await page.viewport(561, 780);
    const data = newProject();
    data.project.releaseBy = propertyOf(data, "Status").id;
    await draw(data);

    await menuButton().click();
    await expect.element(page.getByRole("menu")).toBeVisible();
    expect(items()).toEqual(["Account", "Sign out"]);
    await expect.element(page.getByRole("menuitem", { name: "Account" })).toHaveFocus();
  });
});

/*
 * The room the links took goes to the box that finds a task. While an agent
 * waits the count stands beside it, and the box used to read "F." there.
 */
describe("The search box on a phone", () => {
  for (const width of [390, 360]) {
    test(`reads whole beside a question that waits, at ${width} px`, async () => {
      await page.viewport(width, 780);
      const data = newProject();
      data.project.name = LONG_PROJECT;
      withTask(data, "Aardvark", { Status: "Todo" });
      const agent = withAgent(data, "Reis", minutesAgo(0));
      withRun(data, data.tasks[0], agent, { status: "waiting", step: "Which one?" });
      await draw(data, { user: { ...ME, name: "Wilhelmina Featherstonehaugh" } });

      await expect.element(byTestId("waiting-count")).toHaveTextContent("1 for you");
      await expect.element(byTestId("search-button")).toBeVisible();
      whole(byTestId("search-button").getByText("Find a task"));
      expect(searchWidth()).toBeLessThanOrEqual(208);
      expect(overflow()).toBe(0);
      expect(pastTheBar()).toBe(0);
    });
  }

  test("takes the free room up to its width on a desk", async () => {
    await page.viewport(540, 780);
    await draw(newProject());
    await expect.element(byTestId("search-button")).toBeVisible();
    await expect.poll(searchWidth).toBe(208);
    expect(pastTheBar()).toBe(0);
  });
});

/*
 * A small tablet with a long name at each end of the bar and three cards
 * picked. The bar ran 80 px off its own side here, and the box that finds a
 * task was squeezed to 31 px of border and padding on the way — neither with
 * a sound, because the shell clips what hangs out of it rather than scrolling.
 */
describe("The top bar with cards picked", () => {
  test("keeps every part inside the bar, and the box keeps its floor", async () => {
    await page.viewport(600, 820);
    const data = newProject();
    data.project.name = LONG_PROJECT;
    for (const title of ["Aardvark", "Beetle", "Cricket"])
      withTask(data, title, { Status: "Todo" });
    await draw(data, { user: { ...ME, name: "Wilhelmina Featherstonehaugh" } });

    /* Nothing is picked yet. The names shorten, and the box is never a sliver:
       a box this narrow is a border and its padding and nothing else. */
    await expect.element(byTestId("search-button")).toBeVisible();
    expect(searchWidth()).toBeGreaterThanOrEqual(88);
    expect(pastTheBar()).toBe(0);

    for (const title of ["Aardvark", "Beetle", "Cricket"]) {
      await card(title).getByTestId("card-pick").click();
    }
    await expect.element(byTestId("pick-bar")).toBeVisible();

    /* What gave the room: the ways off this board. What kept its place: the
       picture and the name of the person, and the mark that names the
       project. */
    await expect.element(byTestId("search-button")).not.toBeVisible();
    await expect.element(page.getByTitle("Project settings")).not.toBeVisible();
    await expect.element(byTestId("board-mark")).toBeVisible();
    await expect.element(byTestId("user-name")).toBeVisible();
    expect(pastTheBar()).toBe(0);

    /* The question is longer than the count, so it is measured as well. */
    await byTestId("pick-archive").click();
    await expect.element(byTestId("pick-confirm")).toHaveTextContent("Archive 3 tasks?");
    expect(pastTheBar()).toBe(0);
    await byTestId("pick-archive-no").click();

    /* And it is a loan, not a taking. */
    await byTestId("pick-clear").click();
    await gone(byTestId("pick-bar"));
    await expect.element(byTestId("search-button")).toBeVisible();
    expect(searchWidth()).toBeGreaterThanOrEqual(88);

    /* The floor holds on both sides of the width the names shorten at. It
       used to end there, so the box lost 23 px on one pixel of window. */
    for (const width of [560, 561]) {
      await page.viewport(width, 820);
      await expect.element(byTestId("search-button")).toBeVisible();
      await expect
        .poll(searchWidth, { message: `the box at ${width} px` })
        .toBeGreaterThanOrEqual(88);
      expect(pastTheBar()).toBe(0);
    }
  });
});

/* Was "a new board says where its columns come from" in `e2e/settings.spec.ts`. */
describe("A new board", () => {
  const box = byTestId("first-steps");
  const add = () => box.getByRole("button", { name: "Add a task" });
  const invite = () => box.getByRole("link", { name: "Invite a teammate" });
  const connect = () => box.getByRole("link", { name: "Connect an agent" });

  /** A board where this many tasks were made, and the first `live` still stand. */
  function used(made: number, live = made): BoardData {
    const data = newProject();
    for (let i = 1; i <= made; i++) withTask(data, `Task ${i}`, { Status: "Todo" });
    data.tasks = data.tasks.slice(0, live);
    return data;
  }

  test("a new board says how to add a task, a teammate and an agent", async () => {
    const data = newProject();
    const { sent } = await draw(data);
    await says(
      box,
      "Each column is an option of Status. Every field on a task is yours to change in Settings.",
    );
    const settings = `/p/${data.project.id}/settings`;
    await expect
      .element(box.getByRole("link", { name: "Settings" }))
      .toHaveAttribute("href", `${settings}/properties`);
    await expect.element(invite()).toHaveAttribute("href", `${settings}/people`);
    await expect.element(connect()).toHaveAttribute("href", `${settings}/people#agents`);

    /* The three stand in one line. */
    const tops = [add(), invite(), connect()].map((l) => l.element().getBoundingClientRect().top);
    expect(new Set(tops).size).toBe(1);

    await add().click();
    const input = page.getByPlaceholder("What needs doing?");
    await expect.element(input).toHaveFocus();
    await input.fill("Now it is a real board");
    await userEvent.keyboard("{Enter}");
    await wrote(() => sent("POST", TASKS), 1);
  });

  test("a member who is no admin sees only the sentence and Add a task", async () => {
    const data = newProject();
    data.project.role = "member";
    withPerson(data, "Olive Owner", "owner");
    await draw(data);
    await expect.element(add()).toBeVisible();
    await says(box, "Each column is an option of Status.");
    await gone(invite());
    await gone(connect());
  });

  test("a lone owner keeps the box until the fifth task", async () => {
    await draw(used(4));
    await expect.element(box).toBeVisible();

    /* The fifth, made in this tab, takes it away with no read of the board. */
    await add().click();
    await page.getByPlaceholder("What needs doing?").fill("The fifth");
    await userEvent.keyboard("{Enter}");
    await gone(box);
    await expect.element(column("Todo")).toBeVisible();
  });

  test("with a second member the box goes with the first task", async () => {
    const data = used(1);
    withPerson(data, "Tom Teammate");
    await draw(data);
    await expect.element(column("Todo")).toBeVisible();
    await gone(box);
  });

  test("an agent counts as the second member", async () => {
    const data = used(1);
    withAgent(data, "Builder");
    await draw(data);
    await expect.element(column("Todo")).toBeVisible();
    await gone(box);
  });

  test("the box does not come back when a lone owner archived the five", async () => {
    await draw(used(5, 0));
    await expect.element(column("Todo")).toBeVisible();
    await gone(box);
  });

  test("on a phone the steps wrap in the box, and the box goes with the first task", async () => {
    await page.viewport(390, 780);
    const first = await draw(newProject());
    await expect.element(connect()).toBeVisible();
    const edge = box.element().getBoundingClientRect();
    expect(edge.left).toBeGreaterThanOrEqual(0);
    expect(edge.right).toBeLessThanOrEqual(390);
    await seen();
    await first.screen.unmount();

    await draw(used(1));
    await page.getByRole("button", { name: "Show the column Todo" }).click();
    await expect.element(page.getByText("Task 1", { exact: true })).toBeVisible();
    await expect.element(box).not.toBeVisible();
  });
});
