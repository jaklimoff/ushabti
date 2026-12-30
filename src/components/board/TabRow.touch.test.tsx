import { byTestId } from "@/test/locate";
import { afterEach, describe, expect, test } from "vitest";
import { commands, page } from "vitest/browser";
import {
  type Answer,
  detailOf,
  newProject,
  renderWithBoard,
  withAgent,
  withRun,
  withTask,
} from "@/test/board";
import { serving } from "@/test/panel";
import { seen } from "@/test/shots";
import { BoardShell } from "./BoardApp";

/*
 * The panel's tab row on a phone, in a page made with touch. A long task
 * opens with the row at the panel's bottom edge, and a press there goes to
 * the tab without putting the focus in the comment box, so no keyboard opens.
 */

/*
 * Every line wraps at this width. The editor guesses the height of a wrapped
 * line it has not drawn yet, so the description grows as the panel scrolls.
 */
const LONG = Array.from(
  { length: 30 },
  (_, i) => `Line ${i + 1} of the plan, with enough words to read as one real line.`,
).join("\n");

const scroller = () => document.querySelector<HTMLElement>("[data-panel-scroll]")!;
const row = () => scroller().querySelector<HTMLElement>(':scope > [role="tablist"]')!;
const tabPanel = () => scroller().querySelector<HTMLElement>('[role="tabpanel"]')!;
const activity = () => byTestId("task-panel").getByRole("tab", { name: /^Activity/ });

/**
 * Presses a tab, or the head strip, where it stands. Not Playwright's `click()`: that scrolls its
 * target into view first, which moves the panel under the stuck row, a step
 * for each try. On a slow machine the row then no longer stands at the bottom
 * when the press lands, and the panel rightly does not scroll.
 */
function press(target = activity()) {
  const el = target.element() as HTMLElement;
  const r = el.getBoundingClientRect();
  const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  expect(el.contains(hit), "something covers the target").toBe(true);
  el.click();
}

function view() {
  const s = scroller();
  const top = s.getBoundingClientRect().top + s.clientTop;
  return { top, bottom: top + s.clientHeight };
}

/** A long task open on a phone, with an agent at work on it. */
async function openLong() {
  await page.viewport(390, 780);
  const data = newProject();
  const task = withTask(data, "A long plan", { Status: "Todo" });
  task.description = LONG;
  const run = withRun(data, task, withAgent(data, "Worker"), { step: "Reading" });
  const next = withTask(data, "Another long plan", { Status: "Todo" });
  next.description = LONG;
  const rest = serving(data).answer;
  const answer: Answer = (asked) =>
    asked.method === "GET" && asked.path === `/api/tasks/${task.id}`
      ? { body: { task: detailOf(task, { run: { ...run, steps: [], log: [], logMore: false } }) } }
      : rest(asked);
  await renderWithBoard(<BoardShell initialTask={task.key} />, data, answer);
  await expect.element(byTestId("live-editor")).toBeInTheDocument();
  await expect.element(byTestId("panel-head-run")).toBeVisible();
  await expect.element(byTestId("agent-tab")).toBeVisible();
  await wait(100);
  expect(tabPanel().getBoundingClientRect().top).toBeGreaterThan(view().bottom);
  return { projectId: data.project.id, next };
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function arrived() {
  const s = scroller();
  const atTop = Math.abs(row().getBoundingClientRect().top - view().top) < 1;
  const atEnd = Math.abs(s.scrollTop + s.clientHeight - s.scrollHeight) < 1;
  return atTop || atEnd;
}

/** The panel has arrived, and is still there once nothing moves any more. */
async function endsAtTabs() {
  await expect.poll(arrived, { timeout: 4000 }).toBe(true);
  await wait(500);
  expect(arrived()).toBe(true);
  const content = tabPanel().getBoundingClientRect().top;
  expect(content).toBeLessThan(view().bottom);
  expect(content).toBeGreaterThanOrEqual(row().getBoundingClientRect().bottom - 1);
}

/** The description draws higher than it was, as wrapped lines do. */
function grow(by: number) {
  const box = byTestId("live-editor").element() as HTMLElement;
  box.style.paddingBottom = `${parseFloat(getComputedStyle(box).paddingBottom) + by}px`;
}

afterEach(async () => {
  await commands.reduceMotion(false);
  await page.viewport(1440, 900);
});

describe("The tab row, on a phone", () => {
  test("a long task opens with the row at the bottom edge, and a press goes to Activity", async () => {
    await page.viewport(390, 780);
    expect(matchMedia("(hover: none)").matches).toBe(true);
    const data = newProject();
    const task = withTask(data, "A long plan", { Status: "Todo" });
    task.description = LONG;
    await renderWithBoard(<BoardShell initialTask={task.key} />, data, serving(data).answer);
    await expect.element(byTestId("live-editor")).toBeInTheDocument();
    await expect.element(byTestId("task-panel").getByRole("tablist")).toBeVisible();

    expect(byTestId("task-panel").getByRole("tablist").elements()).toHaveLength(1);
    const r = row().getBoundingClientRect();
    expect(r.top).toBeGreaterThanOrEqual(0);
    expect(r.bottom).toBeLessThanOrEqual(window.innerHeight);
    expect(Math.abs(r.bottom - view().bottom)).toBeLessThan(1);
    expect(tabPanel().getBoundingClientRect().top).toBeGreaterThan(view().bottom);
    await seen(byTestId("task-panel"));

    press();
    await expect.element(activity()).toHaveAttribute("aria-selected", "true");
    await expect.element(activity()).toHaveFocus();
    await endsAtTabs();
    expect(document.activeElement?.closest('[data-testid="comment-box"]')).toBeNull();
  });

  for (const still of [false, true]) {
    const motion = still ? "with reduced motion" : "with a smooth scroll";

    test(`one press on Activity ends at its content, ${motion}`, async () => {
      await commands.reduceMotion(still);
      await openLong();
      press();
      await expect.element(activity()).toHaveAttribute("aria-selected", "true");
      await endsAtTabs();
      // What grows later is followed too.
      grow(150);
      await endsAtTabs();
    });

    test(`one press on the head strip ends at the Agent tab, ${motion}`, async () => {
      await commands.reduceMotion(still);
      await openLong();
      press(byTestId("panel-head-run"));
      await expect.element(byTestId("agent-tab")).toHaveAttribute("aria-selected", "true");
      await endsAtTabs();
    });
  }

  test("a scroll by hand after the press is not pulled back when the description grows", async () => {
    await openLong();
    press();
    await expect.poll(() => scroller().scrollTop).toBeGreaterThan(20);
    scroller().dispatchEvent(new WheelEvent("wheel", { deltaY: -400, bubbles: true }));
    scroller().scrollTop = 10;
    const at = scroller().scrollTop;
    await wait(300);
    grow(150);
    await wait(700);
    expect(Math.abs(scroller().scrollTop - at)).toBeLessThan(1);
  });

  for (const kind of ["touchstart", "pointerdown", "keydown"]) {
    test(`a ${kind} on the way stops the panel there`, async () => {
      await openLong();
      press();
      await expect.poll(() => scroller().scrollTop, { interval: 5 }).toBeGreaterThan(20);
      expect(arrived()).toBe(false);
      byTestId("panel-head-run")
        .element()
        .dispatchEvent(
          kind === "keydown"
            ? new KeyboardEvent(kind, { key: "Shift", bubbles: true })
            : new Event(kind, { bubbles: true }),
        );
      const at = scroller().scrollTop;
      await wait(700);
      grow(150);
      await wait(700);
      // Lines drawn above may move the number, never as far as the tabs.
      expect(scroller().scrollTop - at).toBeLessThan(200);
      expect(arrived()).toBe(false);
    });
  }

  test("a second press on the row on the way still ends at the content", async () => {
    await openLong();
    tabPanel().style.minHeight = "1500px";
    press();
    await expect.poll(() => scroller().scrollTop, { interval: 5 }).toBeGreaterThan(20);
    expect(arrived()).toBe(false);
    const agent = byTestId("agent-tab").element() as HTMLElement;
    agent.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    // The way stopped with the content half in view, so the row no longer
    // stands at the bottom. Put there, as a slow frame can skip that part.
    scroller().scrollTop += tabPanel().getBoundingClientRect().top - view().bottom + 200;
    await wait(80);
    expect(tabPanel().getBoundingClientRect().top).toBeLessThan(view().bottom);
    expect(arrived()).toBe(false);
    agent.click();
    await expect.element(byTestId("agent-tab")).toHaveAttribute("aria-selected", "true");
    await endsAtTabs();
  });

  test("another task opened on the way is not scrolled", async () => {
    const { projectId, next } = await openLong();
    press();
    await expect.poll(() => scroller().scrollTop, { interval: 5 }).toBeGreaterThan(20);
    // A step of the history, as Back takes it: no press of the person ends the way.
    const was = location.href;
    history.replaceState(null, "", `/p/${projectId}?task=${next.key}`);
    window.dispatchEvent(new PopStateEvent("popstate"));
    history.replaceState(null, "", was);
    await expect.element(byTestId("task-title")).toHaveTextContent("Another long plan");
    await wait(700);
    expect(arrived()).toBe(false);
    const at = scroller().scrollTop;
    grow(150);
    await wait(300);
    expect(scroller().scrollTop - at).toBeLessThan(200);
    expect(arrived()).toBe(false);
  });
});
