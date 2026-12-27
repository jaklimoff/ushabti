import { byTestId } from "@/test/locate";
import { afterEach, describe, expect, test } from "vitest";
import { page } from "vitest/browser";
import { newProject, renderWithBoard, withTask } from "@/test/board";
import { serving } from "@/test/panel";
import { seen } from "@/test/shots";
import { BoardShell } from "./BoardApp";

/*
 * The panel's tab row on a phone, in a page made with touch. A long task
 * opens with the row at the panel's bottom edge, and a press there goes to
 * the tab without putting the focus in the comment box, so no keyboard opens.
 */

/*
 * No line wraps at this width. The editor guesses the height of a wrapped line
 * it has not drawn yet, so a press over many of them stops short of the tabs.
 * That is a fault of the panel, not of the press this file tests.
 */
const LONG = Array.from({ length: 60 }, (_, i) => `Line ${i + 1} of the plan.`).join("\n");

const scroller = () => document.querySelector<HTMLElement>("[data-panel-scroll]")!;
const row = () => scroller().querySelector<HTMLElement>(':scope > [role="tablist"]')!;
const tabPanel = () => scroller().querySelector<HTMLElement>('[role="tabpanel"]')!;
const activity = () => byTestId("task-panel").getByRole("tab", { name: /^Activity/ });

/**
 * Presses a tab where it stands. Not Playwright's `click()`: that scrolls its
 * target into view first, which moves the panel under the stuck row, a step
 * for each try. On a slow machine the row then no longer stands at the bottom
 * when the press lands, and the panel rightly does not scroll.
 */
function press() {
  const el = activity().element() as HTMLElement;
  const r = el.getBoundingClientRect();
  const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  expect(el.contains(hit), "something covers the tab").toBe(true);
  el.click();
}

function view() {
  const s = scroller();
  const top = s.getBoundingClientRect().top + s.clientTop;
  return { top, bottom: top + s.clientHeight };
}

afterEach(async () => {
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
    await expect
      .poll(() => {
        const s = scroller();
        const atTop = Math.abs(row().getBoundingClientRect().top - view().top) < 1;
        const atEnd = Math.abs(s.scrollTop + s.clientHeight - s.scrollHeight) < 1;
        return atTop || atEnd;
      })
      .toBe(true);
    const content = tabPanel().getBoundingClientRect().top;
    expect(content).toBeLessThan(view().bottom);
    expect(content).toBeGreaterThanOrEqual(row().getBoundingClientRect().bottom - 1);
    expect(document.activeElement?.closest('[data-testid="comment-box"]')).toBeNull();
  });
});
