import { afterEach, describe, expect, test } from "vitest";
import { page } from "vitest/browser";
import { newProject, renderWithBoard, withTask } from "@/test/board";
import { serving } from "@/test/panel";
import { BoardShell } from "./BoardApp";

/*
 * The panel's values on a phone. At rest a value hides its caret, a chip its
 * ✕ and a field its +, and hover brings them out. A finger has no hover, so
 * here they are drawn all the time. This file runs in a page made with touch,
 * which answers `(hover: none)`.
 */

afterEach(async () => {
  await page.viewport(1440, 900);
});

function opacity(el: Element): number {
  return Number(getComputedStyle(el).opacity);
}

describe("The panel's values, on a phone", () => {
  test("the caret, the ✕ and the + show with no hover", async () => {
    await page.viewport(390, 780);
    expect(matchMedia("(hover: none)").matches).toBe(true);
    const data = newProject();
    const task = withTask(data, "Ship the panel", { Status: "Todo", Labels: ["bug"] });
    await renderWithBoard(<BoardShell initialTask={task.id} />, data, serving(data).answer);

    const remove = page.getByRole("button", { name: "Remove bug" });
    await expect.element(remove).toBeVisible();
    expect(opacity(remove.element())).toBeGreaterThanOrEqual(0.7);

    const add = page.getByRole("button", { name: "Add labels" });
    await expect.element(add).toHaveTextContent("+");
    expect(opacity(add.element())).toBe(1);

    const status = document.querySelector('[data-property="Status"] button[aria-haspopup]');
    const caret = status?.querySelector("svg:last-child");
    expect(caret).toBeTruthy();
    expect(opacity(caret!)).toBe(1);
  });
});
