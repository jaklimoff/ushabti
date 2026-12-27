import { byTestId } from "@/test/locate";
import { afterEach, describe, expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import type { AgentRunDTO, BoardData, TaskDTO } from "@/lib/types";
import {
  detailOf,
  newProject,
  renderWithBoard,
  withAgent,
  withRun,
  withTask,
  type Answer,
} from "@/test/board";
import { seen } from "@/test/shots";
import { BoardShell } from "./BoardApp";

/*
 * The tab row of a task panel stays in reach. Below its place it stands at
 * the panel's bottom edge, past it at the top; a tab pressed at the bottom
 * goes to its content. Browser Mode has the real CSS and the real scroll, so
 * every measure here is what a person sees.
 */

const TASK = /^\/api\/tasks\/([0-9a-f-]+)$/;
const WIDTH_KEY = "ushabti:panel-width";

const LONG = Array.from(
  { length: 30 },
  (_, i) => `Line ${i + 1} of the plan, with enough words to read as one real line.`,
).join("\n");

const CHECKS = Array.from({ length: 8 }, (_, i) => ({
  id: `00000000-0000-4000-8000-00000000000${i}`,
  text: `Check number ${i + 1}`,
  done: i < 3,
  position: `a${i}`,
}));

type Drawn = { data: BoardData; task: TaskDTO; run: AgentRunDTO | null };

function longTask({ run = false, short = false } = {}): Drawn {
  const data = newProject();
  const task = withTask(data, "A long plan", { Status: "Todo" });
  task.description = short ? "One line." : LONG;
  const open = run ? withRun(data, task, withAgent(data, "Worker"), { step: "Reading" }) : null;
  return { data, task, run: open };
}

function serve({ data }: Drawn, short = false): Answer {
  return ({ method, path }) => {
    const id = method === "GET" ? TASK.exec(path)?.[1] : undefined;
    const task = data.tasks.find((t) => t.id === id);
    if (!task) return;
    const run = data.runs.find((r) => r.taskId === task.id) ?? null;
    return {
      body: {
        task: detailOf(task, {
          checklist: short ? [] : CHECKS,
          run: run && { ...run, steps: [], log: [], logMore: false },
        }),
      },
    };
  };
}

async function open(drawn: Drawn, { widest = false, short = false } = {}) {
  window.localStorage.clear();
  if (widest) window.localStorage.setItem(WIDTH_KEY, "99999");
  await renderWithBoard(
    <BoardShell initialTask={drawn.task.key} />,
    drawn.data,
    serve(drawn, short),
    {
      keepStorage: true,
    },
  );
  await expect.element(byTestId("live-editor")).toBeInTheDocument();
  if (!short) await expect.element(page.getByText("Check number 8")).toBeInTheDocument();
  await settle();
}

const scroller = () => document.querySelector<HTMLElement>("[data-panel-scroll]")!;
const row = () => scroller().querySelector<HTMLElement>(':scope > [role="tablist"]')!;
const tabPanel = () => scroller().querySelector<HTMLElement>('[role="tabpanel"]')!;
const tab = (name: RegExp) => byTestId("task-panel").getByRole("tab", { name });

/**
 * Presses a tab where it stands. Not Playwright's `click()`: that scrolls its
 * target into view first, which moves the panel under the stuck row, a step
 * for each try. On a slow machine the row then no longer stands at the bottom
 * when the press lands, and the panel rightly does not scroll.
 */
function press(name: RegExp) {
  const el = tab(name).element() as HTMLElement;
  const r = el.getBoundingClientRect();
  const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  expect(el.contains(hit), "something covers the tab").toBe(true);
  el.click();
}

function edges(el: Element) {
  const r = el.getBoundingClientRect();
  return { top: r.top, bottom: r.bottom };
}

/** The visible part of the scrolling part, inside its border. */
function view() {
  const s = scroller();
  const top = s.getBoundingClientRect().top + s.clientTop;
  return { top, bottom: top + s.clientHeight };
}

const settle = () =>
  new Promise((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 50))),
  );

/** Waits until a smooth scroll has stopped. */
async function scrolled() {
  let last = -1;
  await expect
    .poll(
      async () => {
        await settle();
        const now = scroller().scrollTop;
        const still = now === last;
        last = now;
        return still;
      },
      { timeout: 4000 },
    )
    .toBe(true);
}

function standsAtBottom() {
  const r = edges(row());
  expect(r.top).toBeGreaterThanOrEqual(0);
  expect(r.bottom).toBeLessThanOrEqual(window.innerHeight);
  expect(Math.abs(r.bottom - view().bottom)).toBeLessThan(1);
  // Its place, where the tab panel starts, is below what the panel shows.
  expect(edges(tabPanel()).top).toBeGreaterThan(view().bottom);
}

/** The row at the top of the scrolling part, or the content at its end. */
function arrived() {
  const s = scroller();
  const atTop = Math.abs(edges(row()).top - view().top) < 1;
  const atEnd = Math.abs(s.scrollTop + s.clientHeight - s.scrollHeight) < 1;
  return atTop || atEnd;
}

async function wentToTabs() {
  await expect.poll(arrived, { timeout: 4000 }).toBe(true);
  await scrolled();
  expect(arrived()).toBe(true);
  const content = edges(tabPanel());
  expect(content.top).toBeLessThan(view().bottom);
  expect(content.top).toBeGreaterThanOrEqual(edges(row()).bottom - 1);
}

function overlapsRow(r: { top: number; bottom: number }) {
  const t = edges(row());
  return r.bottom > t.top + 0.5 && r.top < t.bottom - 0.5;
}

/** Where the caret of the description is drawn. */
function caret() {
  const el = page.getByTestId("live-editor").element() as unknown as {
    cmTile?: {
      root?: {
        view?: {
          state: { selection: { main: { head: number } } };
          coordsAtPos(pos: number): { top: number; bottom: number } | null;
        };
      };
    };
  };
  const v = el.cmTile!.root!.view!;
  return v.coordsAtPos(v.state.selection.main.head)!;
}

afterEach(async () => {
  window.localStorage.clear();
  await page.viewport(1440, 900);
});

describe("The tab row stays in reach", () => {
  for (const widest of [false, true]) {
    test(`a long task opens with the row at the bottom edge, and a press goes to Activity, at 1440x900 ${widest ? "widest" : "default"}`, async () => {
      await page.viewport(1440, 900);
      await open(longTask(), { widest });
      if (widest)
        expect(byTestId("task-panel").element().getBoundingClientRect().width).toBeGreaterThan(900);

      // One row, the same one, and it stands at the bottom on a solid ground.
      expect(byTestId("task-panel").getByRole("tablist").elements()).toHaveLength(1);
      standsAtBottom();
      // What takes the focus stops clear of the whole row.
      expect(parseFloat(getComputedStyle(scroller()).scrollPaddingBottom)).toBeGreaterThanOrEqual(
        row().getBoundingClientRect().height - 0.5,
      );
      expect(getComputedStyle(row()).backgroundColor).toMatch(/^rgb\(/);
      await seen(byTestId("task-panel"));

      const address = window.location.href;
      const steps = window.history.length;
      press(/^Activity/);
      await expect.element(tab(/^Activity/)).toHaveAttribute("aria-selected", "true");
      await expect.element(tab(/^Activity/)).toHaveFocus();
      await wentToTabs();
      expect(window.location.href).toBe(address);
      expect(window.history.length).toBe(steps);

      // At the top, a press only changes the tab.
      const at = scroller().scrollTop;
      press(/^Comments/);
      await expect.element(tab(/^Comments/)).toHaveAttribute("aria-selected", "true");
      await expect.element(tab(/^Comments/)).toHaveFocus();
      await settle();
      expect(scroller().scrollTop).toBe(at);
      expect(document.activeElement?.closest('[data-testid="comment-box"]')).toBeNull();
    });
  }

  test("a press on the tab already selected, at the bottom, goes to it too", async () => {
    await open(longTask());
    standsAtBottom();
    press(/^Comments/);
    await wentToTabs();
    await expect.element(tab(/^Comments/)).toHaveFocus();
  });

  test("a short task keeps its row in its place, and a press only changes the tab", async () => {
    await open(longTask({ short: true }), { short: true });
    const r = edges(row());
    expect(r.bottom).toBeLessThan(view().bottom - 1);
    expect(r.top).toBeGreaterThan(view().top + 1);
    expect(edges(tabPanel()).top).toBeLessThan(view().bottom);
    await tab(/^Activity/).click();
    await expect.element(tab(/^Activity/)).toHaveAttribute("aria-selected", "true");
    await settle();
    expect(scroller().scrollTop).toBe(0);
  });

  test("the head strip of a running run brings the Agent tab's content into view from the bottom", async () => {
    await open(longTask({ run: true }));
    press(/^Comments/);
    // The scroll of this press ends first, or it would undo the next line.
    await wentToTabs();
    scroller().scrollTo({ top: 0 });
    await settle();
    standsAtBottom();

    await byTestId("panel-head-run").click();
    await expect.element(byTestId("agent-tab")).toHaveAttribute("aria-selected", "true");
    await wentToTabs();
    const run = edges(byTestId("panel-run").element());
    expect(run.top).toBeGreaterThanOrEqual(edges(row()).bottom - 1);
    expect(run.top).toBeLessThan(view().bottom);
  });

  test("the arrows select, focus and scroll to a tab from the bottom", async () => {
    await open(longTask());
    expect(byTestId("task-panel").getByRole("tablist").elements()).toHaveLength(1);
    standsAtBottom();
    (tab(/^Comments/).element() as HTMLElement).focus({ preventScroll: true });
    await userEvent.keyboard("{ArrowRight}");
    await expect.element(tab(/^Activity/)).toHaveAttribute("aria-selected", "true");
    await expect.element(tab(/^Activity/)).toHaveFocus();
    await wentToTabs();

    // Back at the top of the panel, Home and End do the same.
    scroller().scrollTo({ top: 0 });
    await settle();
    standsAtBottom();
    await userEvent.keyboard("{Home}");
    await expect.element(tab(/^Comments/)).toHaveAttribute("aria-selected", "true");
    await expect.element(tab(/^Comments/)).toHaveFocus();
    await wentToTabs();

    scroller().scrollTo({ top: 0 });
    await settle();
    await userEvent.keyboard("{End}");
    await expect.element(tab(/^Activity/)).toHaveAttribute("aria-selected", "true");
    await wentToTabs();
  });

  test("Tab walks the panel and nothing it focuses lies behind the row", async () => {
    await open(longTask());
    byTestId("task-title").element().closest<HTMLElement>("[contenteditable]")?.focus();
    const seenRow = new Set<Element>();
    let reachedBox = false;
    for (let i = 0; i < 80 && !reachedBox; i++) {
      await userEvent.keyboard("{Tab}");
      await settle();
      const now = document.activeElement as HTMLElement | null;
      if (!now || !scroller().contains(now)) continue;
      if (row().contains(now)) {
        seenRow.add(now);
        continue;
      }
      if (now.closest('[data-testid="comment-box"]')) reachedBox = true;
      const box = now.closest(".cm-content") ? caret() : edges(now);
      expect(overlapsRow(box), `${now.outerHTML.slice(0, 120)} lies behind the row`).toBe(false);
    }
    expect(seenRow.size).toBe(1);
    expect(reachedBox).toBe(true);

    // And back again with Shift+Tab, to the top.
    for (let i = 0; i < 30; i++) {
      await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
      await settle();
      const now = document.activeElement as HTMLElement | null;
      if (!now || !scroller().contains(now) || row().contains(now)) continue;
      const box = now.closest(".cm-content") ? caret() : edges(now);
      expect(overlapsRow(box), `${now.outerHTML.slice(0, 120)} lies behind the row`).toBe(false);
    }
  }, 90_000);

  test("the line typed at the end of a long description stays clear of the row", async () => {
    await open(longTask());
    const box = byTestId("live-editor");
    (box.element() as HTMLElement).focus();
    await userEvent.keyboard("{ControlOrMeta>}{End}{/ControlOrMeta}");
    for (let i = 0; i < 6; i++) {
      await userEvent.keyboard(`{Enter}Typed line ${i + 1}`);
      await settle();
      expect(overlapsRow(caret())).toBe(false);
      expect(caret().bottom).toBeLessThanOrEqual(view().bottom);
    }
  });
});
