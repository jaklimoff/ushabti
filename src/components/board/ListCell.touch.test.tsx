import { byTestId, gone } from "@/test/locate";
import { afterEach, describe, expect, test } from "vitest";
import { page } from "vitest/browser";
import { defaultCardView } from "@/lib/card-view";
import { newProject, optionOf, propertyOf, renderWithBoard, withTask } from "@/test/board";
import { serving } from "@/test/panel";
import { BoardShell } from "./BoardApp";

/*
 * A value changed in its own cell, under a finger. This file runs in a page
 * made with touch, which answers `(hover: none)` as a phone does.
 */

const VALUE = /^\/api\/tasks\/[0-9a-f-]+\/values\/[0-9a-f-]+$/;

afterEach(async () => {
  await page.viewport(1440, 900);
});

describe("A cell's value under a finger", () => {
  test("a tap opens the box inside the window, a tap on a row writes it, and a swipe still scrolls", async () => {
    await page.viewport(390, 780);
    expect(matchMedia("(hover: none)").matches).toBe(true);
    const data = newProject();
    data.cardView = defaultCardView(data.properties, null);
    const task = withTask(data, "Aardvark", { Status: "Todo" });
    for (const view of data.views) view.isDefault = false;
    data.views.push({
      ...data.views[0],
      id: "00000000-0000-4000-8000-777777777777",
      name: "Everything",
      kind: "list",
      position: "z0000000",
      isDefault: true,
    });
    const { sent } = await renderWithBoard(
      <BoardShell initialTask={null} />,
      data,
      serving(data).answer,
    );

    const row = page.getByTestId("list-row").filter({ hasText: "Aardvark" });
    const cell = row.getByRole("button", { name: /^Status of / });
    await expect.element(cell).toBeVisible();
    /* The cells leave the sideways pan to the list: nothing here takes it. */
    expect(getComputedStyle(cell.element()).touchAction).not.toBe("none");
    expect(getComputedStyle(row.element()).touchAction).toBe("manipulation");
    /* At rest, with no hover, the cell wears no ground. */
    expect(getComputedStyle(cell.element(), "::before").backgroundColor).toBe("rgba(0, 0, 0, 0)");

    await cell.click();
    const box = byTestId("cell-box");
    await expect.element(box).toBeVisible();
    const at = box.element().getBoundingClientRect();
    expect(at.left).toBeGreaterThanOrEqual(0);
    expect(at.right).toBeLessThanOrEqual(document.documentElement.clientWidth);
    expect(at.bottom).toBeLessThanOrEqual(window.innerHeight);

    await box.getByRole("option", { name: /In Progress/ }).click();
    await gone(box);
    await expect.poll(() => sent("PUT", VALUE).length).toBe(1);
    expect(sent("PUT", VALUE)[0]).toMatchObject({
      path: `/api/tasks/${task.id}/values/${propertyOf(data, "Status").id}`,
      body: { value: optionOf(data, "Status", "In Progress") },
    });
    await gone(byTestId("task-panel"));
  });
});
