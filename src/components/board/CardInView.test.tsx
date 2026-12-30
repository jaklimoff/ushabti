import { byTestId } from "@/test/locate";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { commands, page, userEvent } from "vitest/browser";
import type { BoardData } from "@/lib/types";
import { newProject, optionOf, renderWithBoard, withTask, type Drawing } from "@/test/board";
import { serving } from "@/test/panel";
import { BoardShell } from "./BoardApp";

/*
 * The card somebody opens stays on screen beside the panel it opened. The
 * columns stand at 21, 301, 581, 861, 1141 and 1421 px in this window, and a
 * panel nobody dragged starts at 884.
 */

beforeEach(() => page.viewport(1280, 800));
afterEach(() => page.viewport(1440, 900));

const card = (title: string) => byTestId("card").filter({ hasText: title });
/* Playwright's own click may scroll the board before it presses. */
const press = (title: string) => (card(title).element() as HTMLElement).click();
const canvas = () => byTestId("board-canvas").element();
const rect = (title: string) => card(title).element().getBoundingClientRect();
/* The panel slides in, so its edge is read from its width and not its place. */
const panelLeft = () =>
  window.innerWidth - byTestId("task-panel").element().getBoundingClientRect().width;
const frames = () => new Promise((r) => setTimeout(r, 150));

function project(): BoardData {
  const data = newProject();
  for (const status of ["Later", "Backlog", "Todo", "In Progress", "Ready", "Done"])
    withTask(data, `In ${status}`, { Status: status });
  return data;
}

function draw(data: BoardData, initialTask: string | null = null, how: Drawing = {}) {
  return renderWithBoard(<BoardShell initialTask={initialTask} />, data, serving(data).answer, how);
}

async function standsClear(title: string) {
  await expect.element(byTestId("task-title")).toHaveTextContent(title);
  await expect.poll(() => panelLeft() - rect(title).right).toBeGreaterThanOrEqual(11);
  expect(rect(title).left).toBeGreaterThanOrEqual(canvas().getBoundingClientRect().left);
}

/** A step of the history to a task, as Back takes it. */
function stepTo(projectId: string, key: string) {
  const was = location.href;
  history.replaceState(null, "", `/p/${projectId}?task=${key}`);
  window.dispatchEvent(new PopStateEvent("popstate"));
  history.replaceState(null, "", was);
}

describe("The open card beside its panel", () => {
  test("a card in a column under the panel comes clear of it, by a press and by Enter", async () => {
    await draw(project());
    await card("In Ready").click();
    await standsClear("In Ready");
    // Just enough: the gap is the board's own padding.
    expect(panelLeft() - rect("In Ready").right).toBeLessThan(14);

    await userEvent.keyboard("{Escape}{Escape}");
    await expect.element(byTestId("task-panel")).not.toBeInTheDocument();
    canvas().scrollLeft = 0;
    (card("In Progress").element() as HTMLElement).focus({ preventScroll: true });
    await userEvent.keyboard("{Enter}");
    await standsClear("In In Progress");
  });

  test("it stands clear of a panel somebody dragged wider", async () => {
    await draw(project());
    await card("In Todo").click();
    await expect.element(byTestId("task-panel")).toBeVisible();
    const panel = byTestId("task-panel").element();
    await Promise.all(panel.getAnimations().map((a) => a.finished));
    const was = panelLeft();
    const grip = byTestId("panel-grip").element().getBoundingClientRect();
    await commands.dragOn("panel-grip", { x: grip.width / 2, y: 240 }, { x: -200, y: 0 });
    await expect.poll(panelLeft).toBe(was - 200);

    press("In Progress");
    await standsClear("In In Progress");
    // The last column has room to come clear too.
    press("In Done");
    await standsClear("In Done");
  });

  test("a card that is clear already moves nothing", async () => {
    await draw(project());
    canvas().scrollLeft = 40;
    press("In Todo");
    await expect.element(byTestId("task-title")).toHaveTextContent("In Todo");
    await frames();
    expect(canvas().scrollLeft).toBe(40);
  });

  test("a task opened from the search is in view, and the focus is in the panel", async () => {
    await draw(project());
    await byTestId("search-button").click();
    await byTestId("search-box").fill("In Done");
    await expect.element(byTestId("search-hit").first()).toMatchTextContent(/In Done/);
    await userEvent.keyboard("{Enter}");
    await standsClear("In Done");
    await expect
      .poll(() => byTestId("task-panel").element().contains(document.activeElement))
      .toBe(true);
  });

  for (const cold of [false, true])
    test(`a task opened from its address is in view${cold ? ", when its panel comes late" : ""}`, async () => {
      const data = project();
      await draw(data, data.tasks[4].key, { cold });
      await standsClear("In Ready");
      await expect
        .poll(() => byTestId("task-panel").element().contains(document.activeElement))
        .toBe(true);
    });

  test("Back brings the card of its task into view", async () => {
    const data = project();
    await draw(data, data.tasks[1].key);
    await standsClear("In Backlog");
    stepTo(data.project.id, data.tasks[4].key);
    await standsClear("In Ready");
  });

  test("its column scrolls only when the card is not in view there", async () => {
    const data = newProject();
    for (let i = 1; i <= 30; i += 1) withTask(data, `Row ${i}.`, { Status: "Ready" });
    await draw(data, data.tasks[1].key);
    await standsClear("Row 2.");
    const body = card("Row 2.").element().closest('[data-testid="column-body"]')!;
    expect(body.scrollTop).toBe(0);

    stepTo(data.project.id, data.tasks[27].key);
    await standsClear("Row 28.");
    await expect.poll(() => body.scrollTop).toBeGreaterThan(0);
    // The browser rounds where a scroll stops, so a part of a pixel may be left over.
    await expect
      .poll(() => rect("Row 28.").bottom - body.getBoundingClientRect().bottom)
      .toBeLessThan(1);
  });

  test("a close leaves the board where it is, and the room goes once it is scrolled away", async () => {
    await draw(project());
    const end = canvas().scrollWidth;
    press("In Done");
    await standsClear("In Done");
    const at = canvas().scrollLeft;
    expect(at).toBeGreaterThan(end - canvas().clientWidth);

    await byTestId("task-panel").getByRole("button", { name: "Close task" }).click();
    await expect.element(byTestId("task-panel")).not.toBeInTheDocument();
    await frames();
    expect(canvas().scrollLeft).toBe(at);

    canvas().scrollLeft = 100;
    await expect.poll(() => canvas().scrollWidth).toBe(end);
    expect(canvas().scrollLeft).toBe(100);
  });

  test("a card with no place on the board moves nothing", async () => {
    const data = project();
    data.views[0].startFolded = [optionOf(data, "Status", "Done")];
    const [archived] = data.tasks.splice(4, 1);
    data.archived.push({ ...archived, archivedAt: "2026-10-08T09:00:00.000Z", shippedIn: null });
    const done = data.tasks.find((t) => t.title === "In Done")!;
    await renderWithBoard(
      <BoardShell initialTask={null} />,
      data,
      serving(data, undefined, [archived]).answer,
    );
    await expect.element(card("In Todo")).toBeVisible();
    canvas().scrollLeft = 60;
    for (const key of [done.key, archived.key]) {
      stepTo(data.project.id, key);
      await expect.element(byTestId("task-panel")).toHaveAttribute("aria-label", `Task ${key}`);
      await frames();
      expect(canvas().scrollLeft).toBe(60);
    }
  });

  test("where the panel covers the board, nothing moves", async () => {
    await page.viewport(900, 800);
    const data = project();
    await draw(data, data.tasks[4].key);
    await expect.element(byTestId("task-title")).toHaveTextContent("In Ready");
    await frames();
    expect(canvas().scrollLeft).toBe(0);
  });
});
