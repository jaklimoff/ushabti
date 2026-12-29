import { byTestId } from "@/test/locate";
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import {
  COLD_PARTS,
  detailOf,
  newProject,
  renderWithBoard,
  withTask,
  type Answer,
} from "@/test/board";
import { BoardShell } from "./BoardApp";
import { loaded, loadFilterPanels, loadPickBar, loadSearchPalette, loadTaskPanel } from "./warm";

/*
 * The palette, the pick bar and the filter and sort panels are not in a
 * board's first load. These draw the board cold, with the idle fetches held,
 * so every press here is the first, before its chunk is in the browser.
 */

/* The palette's chunk comes only when a test lets it, so a key pressed
   before then is certainly pressed in the stand-in. A module is fetched
   once a file, so only the first test that asks for it waits. */
const palette = vi.hoisted(() => {
  let open = () => {};
  const came = new Promise<void>((done) => (open = done));
  return { came, open: () => open() };
});
vi.mock("./SearchPalette", async (original) => {
  await palette.came;
  return original();
});

function holdIdle() {
  vi.stubGlobal("requestIdleCallback", () => 0);
  vi.stubGlobal("cancelIdleCallback", () => {});
}

/* A board warms what the pointer rests on: Find a task warms the palette on
   pointerenter, the canvas the task panel. The files of a run share one
   mouse, so another file's hover can land on this board and fetch a part
   these tests need cold. The pointer's comings and goings stop at the
   document here, before React hears them; a press still reaches the board.
   They stay stopped between two tests as well, because the board of the last
   test is still drawn then. */
const PASSING = [
  "pointerover",
  "pointerout",
  "pointerenter",
  "pointerleave",
  "mouseover",
  "mouseout",
];
const unheard = (event: Event) => event.stopPropagation();
beforeAll(() => {
  for (const type of PASSING) document.addEventListener(type, unheard, true);
});
afterAll(() => {
  for (const type of PASSING) document.removeEventListener(type, unheard, true);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("What opens on a press, on a cold board", () => {
  /* First in the file, because it is the one that holds the chunk. */
  test("an Enter pressed before the palette came opens the task once it comes", async () => {
    holdIdle();
    const data = newProject();
    withTask(data, "Write the copy");
    const task = withTask(data, "Ship the release");
    const answer: Answer = ({ method, path }) =>
      method === "GET" && path === `/api/tasks/${task.id}`
        ? { body: { task: detailOf(task) } }
        : undefined;
    await renderWithBoard(<BoardShell initialTask={null} />, data, answer, { cold: true });

    await userEvent.keyboard("/");
    await userEvent.keyboard(task.key);
    /* Every render the words ask for is over before the Enter, so nothing
       draws Search again after it: the Enter has to reach the palette on
       its own. */
    await expect.element(byTestId("search-box")).toHaveValue(task.key);
    await new Promise((settled) => setTimeout(settled, 200));
    await userEvent.keyboard("{Enter}");
    /* Still the stand-in: the Enter was pressed there. */
    await expect.element(byTestId("search-waiting")).toBeInTheDocument();
    expect(loaded.searchPalette).toBeUndefined();

    palette.open();
    await expect.element(byTestId("task-title")).toHaveTextContent("Ship the release");
  });

  test("a cold board starts without the parts an earlier board of the file fetched", async () => {
    holdIdle();
    await Promise.all([loadTaskPanel(), loadSearchPalette(), loadPickBar(), loadFilterPanels()]);
    for (const part of COLD_PARTS) expect(loaded[part]).toBeDefined();

    const data = newProject();
    withTask(data, "Write the copy");
    await renderWithBoard(<BoardShell initialTask={null} />, data, undefined, { cold: true });
    /* A part the first render asked for takes a moment to come. */
    await vi.dynamicImportSettled();
    for (const part of COLD_PARTS) expect(loaded[part]).toBeUndefined();
  });

  test("a part still on its way when a cold board is drawn does not land on it", async () => {
    holdIdle();
    void loadPickBar();
    void loadSearchPalette();

    await renderWithBoard(<BoardShell initialTask={null} />, newProject(), undefined, {
      cold: true,
    });
    await vi.dynamicImportSettled();
    for (const part of COLD_PARTS) expect(loaded[part]).toBeUndefined();
  });

  test("`/` puts the focus in the box at once, and the words typed before the palette came stay", async () => {
    holdIdle();
    const data = newProject();
    withTask(data, "Write the copy");
    await renderWithBoard(<BoardShell initialTask={null} />, data, undefined, { cold: true });
    expect(loaded.searchPalette).toBeUndefined();

    await userEvent.keyboard("/");
    /* The box has the focus in the same frame as the press. */
    const box = document.querySelector<HTMLInputElement>('[data-testid="search-box"]');
    expect(box).not.toBeNull();
    expect(document.activeElement).toBe(box);
    await userEvent.keyboard("copy");

    await expect.element(byTestId("search-palette")).toBeInTheDocument();
    await expect.element(byTestId("search-box")).toHaveFocus();
    await expect.element(byTestId("search-box")).toHaveValue("copy");
    await expect.element(byTestId("search-hit").first()).toBeVisible();
    expect(byTestId("search-hit").first().element().textContent).toContain("Write the copy");
    /* The next key lands after the words, not over them. */
    await userEvent.keyboard("!");
    await expect.element(byTestId("search-box")).toHaveValue("copy!");

    await userEvent.keyboard("{Escape}");
    await expect.element(byTestId("search-palette")).not.toBeInTheDocument();
  });

  test("a pick shows the bar on the first press", async () => {
    holdIdle();
    const data = newProject();
    withTask(data, "Write the copy");
    await renderWithBoard(<BoardShell initialTask={null} />, data, undefined, { cold: true });
    expect(loaded.pickBar).toBeUndefined();

    await byTestId("card").first().getByTestId("card-pick").click();
    await expect.element(byTestId("pick-bar")).toBeVisible();
  });

  test("Filter and Sort open their panels on the first press", async () => {
    holdIdle();
    const data = newProject();
    withTask(data, "Write the copy");
    await renderWithBoard(<BoardShell initialTask={null} />, data, undefined, { cold: true });
    expect(loaded.filterPanels).toBeUndefined();

    await byTestId("filter-button").click();
    await expect.element(page.getByRole("listbox")).toBeVisible();
    await byTestId("filter-button").click();
    await byTestId("sort-button").click();
    await expect.element(byTestId("sort-menu")).toBeVisible();
  });

  test("a list's cell opens its value box on the first press, from a chunk of its own", async () => {
    holdIdle();
    const data = newProject();
    withTask(data, "Write the copy");
    for (const view of data.views) view.isDefault = view.kind === "list";
    await renderWithBoard(<BoardShell initialTask={null} />, data, undefined, { cold: true });
    delete loaded.cellBox;
    await expect.element(byTestId("list-row")).toBeVisible();
    expect(loaded.cellBox).toBeUndefined();

    await byTestId("list-row")
      .getByRole("button", { name: /^Priority of / })
      .click();
    await expect.element(byTestId("cell-box").getByRole("combobox")).toHaveFocus();
    expect(loaded.cellBox).toBeDefined();
  });
});
