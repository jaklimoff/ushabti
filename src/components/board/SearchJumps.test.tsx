import type { ReactNode } from "react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { page, userEvent, type Locator } from "vitest/browser";
import { recentKey } from "@/lib/jumps";
import type { ProjectNow } from "@/lib/queries";
import type { BoardData } from "@/lib/types";
import { newProject, optionOf, propertyOf, renderWithBoard, withTask } from "@/test/board";
import { pushed } from "@/test/next-navigation";
import { serving } from "@/test/panel";
import { SidebarProvider } from "@/components/ui/SidebarProvider";
import { BoardShell } from "./BoardApp";

/*
 * The palette before any words, and the jumps: a view, a page, another
 * project and New task. What a name matches is `jumpSections()`'s, which has
 * unit tests of its own.
 */

const byTestId = (id: string) => page.getByTestId(id);
const box = () => byTestId("search-box");
const section = (id: string) => byTestId(`search-section-${id}`);
const jump = (name: string) => byTestId("search-jump").filter({ hasText: name });
const column = (name: string) =>
  byTestId("column").filter({
    has: byTestId("column-name").filter({ hasText: new RegExp(`^${name}$`, "i") }),
  });

/** The element's words hold `text`. `toHaveTextContent` asks for all of them. */
async function says(locator: Locator, text: string) {
  await expect.poll(() => locator.element().textContent ?? "").toContain(text);
}

async function gone(locator: Locator) {
  await expect.element(locator).not.toBeInTheDocument();
}

const texts = (locator: Locator) => locator.elements().map((el) => el.textContent ?? "");

const harbour: ProjectNow = {
  id: "00000000-0000-4000-a000-000000000001",
  key: "HAR",
  name: "Harbour",
  color: "#c97a5a",
  waiting: 0,
  handedOver: 0,
  agents: [],
  lastAt: null,
};

/** The board inside the sidebar's provider, as the layout draws it. */
async function draw(data: BoardData, inbox = { count: 0, any: false }) {
  const mine: ProjectNow = { ...harbour, ...data.project, id: data.project.id };
  const around = (board: ReactNode) => (
    <SidebarProvider projects={[harbour, mine]} lists={[]} inbox={inbox} folded>
      {board}
    </SidebarProvider>
  );
  return renderWithBoard(<BoardShell initialTask={null} />, data, serving(data).answer, {
    around,
    // What this browser opened lately is the point of some of these tests.
    keepStorage: true,
  });
}

async function openPalette() {
  await byTestId("search-button").click();
  await expect.element(box()).toHaveFocus();
}

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  pushed.length = 0;
});

describe("Before any words", () => {
  test("the palette lists the tasks opened lately, the views, the pages and New task", async () => {
    const data = newProject();
    const first = withTask(data, "First opened", { Status: "Todo" });
    const second = withTask(data, "Second opened", { Status: "Todo" });
    withTask(data, "Never opened", { Status: "Todo" });
    // A task opened here and then deleted by somebody: it is on no board.
    // The first was opened before the moment was kept, so it has none.
    const fiveAgo = new Date(Date.now() - 5 * 60_000 - 5_000).toISOString();
    localStorage.setItem(
      recentKey(data.project.id),
      JSON.stringify([{ id: second.id, at: fiveAgo }, { id: "gone-task", at: fiveAgo }, first.id]),
    );
    await draw(data, { count: 2, any: true });
    await openPalette();

    await expect.element(box()).toHaveAttribute("placeholder", "Search or jump to…");
    const heads = byTestId("search-hits").getByRole("group");
    await expect.poll(() => heads.elements().length).toBe(4);
    expect(heads.elements().map((el) => el.getAttribute("aria-labelledby"))).toEqual([
      "board-search-hits-recent",
      "board-search-hits-views",
      "board-search-hits-goto",
      "board-search-hits-actions",
    ]);
    await says(section("recent"), "Opened lately");
    // Newest first, and the deleted one is not there. Each says when this
    // browser opened it; the one from the old list says nothing.
    expect(texts(section("recent").getByTestId("search-hit"))).toEqual([
      `${second.key}Second opened5m`,
      `${first.key}First opened`,
    ]);

    // The views in the order of the strip, by name only; the main one says so.
    await says(section("views"), "Views2Board");
    expect(texts(section("views").getByTestId("search-jump"))).toEqual(["Boardmain", "List"]);
    // The pages the top bar and the sidebar offer, the Inbox with what is new.
    // Releases are off, so no Changelog; another project waits for a word.
    expect(texts(section("goto").getByTestId("search-jump"))).toEqual([
      "Inbox2",
      "Archived",
      "Settings",
    ]);
    await expect
      .element(section("goto").getByTestId("search-badge"))
      .toHaveAttribute("title", "2 new");
    // The input holds the focus, so New task offers no `n` it could not keep.
    expect(texts(section("actions").getByTestId("search-jump"))).toEqual(["New task"]);
    await says(byTestId("search-foot"), "Type to search this project");
    // At the end of the foot, after the key hints.
    expect(byTestId("search-foot").element().lastElementChild?.textContent).toBe(
      "Type to search this project",
    );

    // The pane previews a task opened lately as it previews a hit.
    await expect.element(byTestId("search-pane")).toHaveAttribute("data-task", second.key);
    // The arrows walk every row across the headings, and wrap.
    await userEvent.keyboard("{ArrowDown}{ArrowDown}");
    await says(byTestId("search-pane-jump"), "Enter opens the view Board.");
    await userEvent.keyboard("{ArrowUp}{ArrowUp}{ArrowUp}");
    await says(byTestId("search-pane-jump"), "Enter opens a new task where the n key would.");
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(byTestId("search-pane")).toHaveAttribute("data-task", second.key);

    // Words put the foot's line away.
    await userEvent.keyboard("first");
    await expect
      .poll(() => byTestId("search-foot").element().textContent)
      .not.toContain("Type to search");
  });

  test("a task opened from the palette is opened lately the next time", async () => {
    const data = newProject();
    const task = withTask(data, "Open me once", { Status: "Todo" });
    await draw(data);
    await openPalette();
    await gone(section("recent"));

    await userEvent.keyboard("open me");
    await userEvent.keyboard("{Enter}");
    await expect.element(byTestId("task-title")).toHaveTextContent("Open me once");
    const stored = () =>
      JSON.parse(localStorage.getItem(recentKey(data.project.id)) ?? "[]") as {
        id: string;
        at: string;
      }[];
    await expect.poll(() => stored().map((one) => one.id)).toEqual([task.id]);
    // With the moment it was opened, which the row reads back as "now".
    expect(Date.now() - new Date(stored()[0].at).getTime()).toBeLessThan(60_000);

    await openPalette();
    await userEvent.keyboard("{Backspace}");
    await says(section("recent"), "Open me once");
    await expect.element(section("recent").getByTestId("search-opened")).toHaveTextContent("now");
  });

  test("a list stored before the moment was kept still opens the palette", async () => {
    const data = newProject();
    const old = withTask(data, "Opened long ago", { Status: "Todo" });
    localStorage.setItem(recentKey(data.project.id), JSON.stringify([old.id]));
    await draw(data);
    await openPalette();
    await says(section("recent"), "Opened long ago");
    await gone(section("recent").getByTestId("search-opened"));
  });

  test("the palette opens when storage throws", async () => {
    const data = newProject();
    withTask(data, "Still here", { Status: "Todo" });
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("The storage is denied");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("The storage is denied");
    });
    await draw(data);
    await openPalette();
    await gone(section("recent"));
    await expect.element(section("views")).toBeVisible();

    // Opening a task writes nothing it can keep, and breaks nothing.
    await userEvent.keyboard("still");
    await userEvent.keyboard("{Enter}");
    await expect.element(byTestId("task-title")).toHaveTextContent("Still here");
  });
});

describe("One calm list", () => {
  test("every row is one height, with its mark in one 16 px column", async () => {
    const data = newProject();
    const urgent = withTask(data, "Wears its colour", { Status: "Todo", Priority: "Urgent" });
    const plain = withTask(data, "Wears none", { Status: "Todo" });
    localStorage.setItem(recentKey(data.project.id), JSON.stringify([urgent.id, plain.id]));
    await draw(data, { count: 3, any: true });
    await openPalette();
    await says(section("actions"), "New task");

    // Measured once the palette has finished growing in.
    const dialog = page.getByRole("dialog", { name: "Search or jump to" }).element();
    await Promise.all(dialog.getAnimations().map((a) => a.finished));
    const rows = byTestId("search-hits").getByRole("option").elements();
    expect(rows.length).toBe(8);
    const box = (el: Element) => el.getBoundingClientRect();
    const list = box(byTestId("search-hits").getByRole("listbox").element());
    for (const row of rows) {
      // 32 px, and edge to edge across the list.
      expect(box(row).height).toBe(32);
      expect(box(row).left).toBe(list.left);
      expect(getComputedStyle(row).paddingLeft).toBe("16px");
      const lead = row.querySelector('[data-testid="search-lead"]')!;
      expect(box(lead).width).toBe(16);
      expect(box(lead).left).toBe(list.left + 16);
    }

    // A task leads with the colour its card wears, by the card's own edge,
    // and a task whose card wears none leads with an empty slot.
    const recent = section("recent").getByTestId("search-hit");
    await expect
      .element(recent.first().getByTestId("search-hit-accent"))
      .toHaveStyle({ backgroundColor: "rgb(224, 87, 77)" });
    await gone(recent.nth(1).getByTestId("search-hit-accent"));
    await expect.element(recent.nth(1).getByTestId("search-lead")).toBeInTheDocument();
  });

  test("sections part by a rule, and the row under the cursor has an accent edge", async () => {
    const data = newProject();
    await draw(data);
    await openPalette();
    await says(section("actions"), "New task");

    const tops = ["views", "goto", "actions"].map(
      (id) =>
        getComputedStyle(page.getByTestId(`search-section-${id}`).element().firstElementChild!)
          .borderTopWidth,
    );
    expect(tops).toEqual(["0px", "1px", "1px"]);

    const lit = byTestId("search-hits").getByRole("option").first();
    await expect.element(lit).toHaveAttribute("aria-selected", "true");
    expect(getComputedStyle(lit.element()).boxShadow).toMatch(/2px 0px 0px 0px inset/);
    const other = byTestId("search-hits").getByRole("option").nth(1).element();
    expect(getComputedStyle(other).boxShadow).toBe("none");
  });
});

describe("Jumping", () => {
  test("a view's name and Enter opens that view, as its pill does", async () => {
    const data = newProject();
    withTask(data, "A task", { Status: "Todo" });
    await draw(data);
    const pill = (name: string) => byTestId("view-pill").filter({ hasText: name });
    await expect.element(pill("Board")).toHaveAttribute("aria-current", "true");

    await openPalette();
    await userEvent.keyboard("list");
    await expect.element(jump("List")).toHaveAttribute("aria-selected", "true");
    await userEvent.keyboard("{Enter}");
    await gone(box());
    await expect.element(pill("List")).toHaveAttribute("aria-current", "true");
    expect(new URL(window.location.href).searchParams.get("view")).toBe(data.views[1].id);
  });

  test("a jump to another view with the Filter panel open changes no rule there", async () => {
    const data = newProject();
    withTask(data, "A task", { Status: "Todo" });
    // The list has a rule of its own, which a stale place in the panel would tick.
    data.views[1].filters = {
      rules: [
        {
          propertyId: propertyOf(data, "Status").id,
          op: "is",
          values: [optionOf(data, "Status", "Todo")],
        },
      ],
    };
    const { sent } = await draw(data);
    const pill = (name: string) => byTestId("view-pill").filter({ hasText: name });
    await byTestId("filter-button").click();
    await byTestId("filter-search").fill("Status");
    await userEvent.keyboard("{Enter}");
    await expect.element(byTestId("filter-menu")).toBeVisible();

    // Mod+K, so no press outside the panel closes it on the way.
    const mod = navigator.platform.startsWith("Mac") ? "Meta" : "Control";
    await userEvent.keyboard(`{${mod}>}k{/${mod}}`);
    await expect.element(box()).toHaveFocus();
    await userEvent.keyboard("list");
    await expect.element(jump("List")).toHaveAttribute("aria-selected", "true");
    await userEvent.keyboard("{Enter}");
    await expect.element(pill("List")).toHaveAttribute("aria-current", "true");

    // The panel closed with the old view, so the next key ticks nothing.
    await gone(byTestId("filter-menu"));
    await userEvent.keyboard("{Enter}");
    expect(sent("PUT").filter((r) => r.path.endsWith("/lens"))).toEqual([]);
    expect(sent("PATCH").filter((r) => r.path.startsWith("/api/views/"))).toEqual([]);
    // Opened again, it starts afresh: on the list of properties.
    await userEvent.keyboard("{Escape}");
    await byTestId("filter-button").click();
    await expect.element(byTestId("filter-search")).toBeVisible();
  });

  test("a project's name and Enter opens its board, and a page goes to its page", async () => {
    const data = newProject();
    await draw(data);

    await openPalette();
    await userEvent.keyboard("harb");
    await says(section("goto"), "HARHarbourProject");
    await userEvent.keyboard("{Enter}");
    await gone(box());
    expect(pushed).toEqual([`/p/${harbour.id}`]);

    await openPalette();
    await userEvent.keyboard("archived");
    await userEvent.keyboard("{Enter}");
    await gone(box());
    expect(pushed).toEqual([`/p/${harbour.id}`, `/p/${data.project.id}/archived`]);
  });

  test("New task opens the composer where the n key would", async () => {
    const data = newProject();
    withTask(data, "Where the cursor is", { Status: "In Progress" });
    await draw(data);

    await openPalette();
    await userEvent.keyboard("new task");
    await userEvent.keyboard("{Enter}");
    await gone(box());
    const input = page.getByPlaceholder("What needs doing?");
    await expect.element(input).toHaveFocus();
    // The cursor rests on the top card of the first column that has one, and
    // n would add there.
    await expect.element(column("In Progress").getByPlaceholder("What needs doing?")).toBeVisible();
  });

  /* From e2e/search-jumps.spec.ts: a view jumped to, then New task there. */
  test("on a list jumped to, New task opens the list's composer", async () => {
    const data = newProject();
    withTask(data, "Write the release notes", { Status: "Todo" });
    await draw(data);

    await openPalette();
    await userEvent.keyboard("list");
    await userEvent.keyboard("{Enter}");
    await gone(box());
    await expect.element(byTestId("list-add")).toBeVisible();

    await openPalette();
    await userEvent.keyboard("new task");
    await userEvent.keyboard("{Enter}");
    await gone(box());
    const input = byTestId("list-view").getByPlaceholder("What needs doing?");
    await expect.element(input).toHaveFocus();
  });
});

describe("The pane for a view and a page", () => {
  const pane = () => byTestId("search-pane-jump");

  test("a board's pane says its kind, what it is set to and its columns small", async () => {
    const data = newProject();
    const priority = propertyOf(data, "Priority");
    const board = data.views.find((v) => v.kind === "board")!;
    board.filters = {
      rules: [
        { propertyId: priority.id, op: "is", values: [optionOf(data, "Priority", "Urgent")] },
      ],
    };
    board.sort = { columnId: priority.id, direction: "asc" };
    withTask(data, "Fix the login", { Status: "Todo", Priority: "Urgent" });
    withTask(data, "Write the guide", { Status: "Todo", Priority: "Low" });
    withTask(data, "Ship the fix", { Status: "In Progress", Priority: "Urgent" });
    withTask(data, "Plan the next", { Status: "Backlog", Priority: "Urgent" });
    await draw(data);
    await openPalette();

    await expect.element(pane()).toHaveAttribute("data-jump", "view");
    await expect.element(byTestId("search-pane-kind")).toHaveTextContent("View · a board");
    await expect.element(byTestId("search-pane-name")).toHaveTextContent("Board");
    await says(byTestId("search-pane-set"), "ColumnsStatus");
    await expect.element(byTestId("search-pane-filters")).toHaveTextContent("Priority is Urgent");
    await says(byTestId("search-pane-sort"), "Priority");

    // Four columns at most, each its name, its count and a bar a task.
    const columns = byTestId("search-pane-column");
    expect(texts(columns)).toEqual(["Later0", "Backlog1", "Todo1", "In Progress1"]);
    expect(columns.elements()[2].querySelectorAll('[data-testid="search-pane-bar"]').length).toBe(
      1,
    );
    // The bar wears the colour its card does: Urgent.
    const bar = columns
      .elements()[2]
      .querySelector<HTMLElement>('[data-testid="search-pane-bar"]')!;
    expect(getComputedStyle(bar).borderLeftColor).toBe("rgb(224, 87, 77)");
    // The rest are counted as the board draws them.
    const onBoard = byTestId("column").elements().length;
    await expect
      .element(byTestId("search-pane-more-columns"))
      .toHaveTextContent(`${onBoard - 4} more columns`);

    await says(byTestId("search-pane-foot"), "Enter opens the view Board.");
    await says(byTestId("search-pane-foot"), "3 tasks");
  });

  test("a list's pane follows no property, and says None and By hand", async () => {
    const data = newProject();
    withTask(data, "One", { Status: "Todo" });
    withTask(data, "Two", { Status: "Done" });
    await draw(data);
    await openPalette();
    await userEvent.keyboard("{ArrowDown}");

    await expect.element(byTestId("search-pane-kind")).toHaveTextContent("View · a list");
    await expect.element(byTestId("search-pane-name")).toHaveTextContent("List");
    expect(byTestId("search-pane-set").element().textContent).not.toContain("Columns");
    await expect.element(byTestId("search-pane-filters")).toHaveTextContent("None");
    await expect.element(byTestId("search-pane-sort")).toHaveTextContent("By hand");
    await gone(byTestId("search-pane-columns"));
    await says(byTestId("search-pane-foot"), "2 tasks");
  });

  test("a page says its one line, and the Inbox how many are new", async () => {
    const data = newProject();
    await draw(data, { count: 2, any: true });
    await openPalette();

    await jump("Inbox").hover();
    await expect.element(pane()).toHaveAttribute("data-jump", "page");
    await expect.element(byTestId("search-pane-name")).toHaveTextContent("Inbox");
    await expect
      .element(byTestId("search-pane-line"))
      .toHaveTextContent("2 new lines since you last looked.");

    await jump("Archived").hover();
    await expect.element(byTestId("search-pane-name")).toHaveTextContent("Archived");
    await expect.element(byTestId("search-pane-line")).toHaveTextContent("Enter goes to Archived.");
  });

  test("moving the cursor through the views and the pages sends no request", async () => {
    const data = newProject();
    withTask(data, "One", { Status: "Todo" });
    const { sent } = await draw(data, { count: 1, any: true });
    const asked = () => sent().filter((r) => !r.path.endsWith("/stream"));
    await openPalette();
    const before = asked().length;

    for (let i = 0; i < 6; i++) {
      await userEvent.keyboard("{ArrowDown}");
      await expect.element(pane()).toBeVisible();
    }
    await jump("Settings").hover();
    await expect.element(byTestId("search-pane-name")).toHaveTextContent("Settings");

    expect(asked().slice(before)).toEqual([]);
  });
});
