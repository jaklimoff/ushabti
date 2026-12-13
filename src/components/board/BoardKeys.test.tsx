import { describe, expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import type { BoardData } from "@/lib/types";
import { newProject, renderWithBoard, withTask } from "@/test/board";
import { serving } from "@/test/panel";
import { BoardShell } from "./BoardApp";

/*
 * The board's menus, drawers and the pick bar, read by a keyboard and a
 * screen reader: roles, where the focus goes, and what is announced.
 */

const byTestId = (id: string) => page.getByTestId(id);

/**
 * A mouse press on the Card button, as the browser sends it: pointerdown,
 * then click. The drawer lies over the button, so the press is sent to the
 * button itself. It moves no focus, as a press in Safari does not.
 */
async function pressCardButton() {
  const button = document.querySelector<HTMLElement>('[data-testid="card-button"]')!;
  button.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
  /* A hand takes longer than a render between the two. */
  await new Promise((r) => setTimeout(r, 50));
  button.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0 }));
  button.click();
}
const card = (title: string) => byTestId("card").filter({ hasText: title });

function project(): BoardData {
  const data = newProject();
  withTask(data, "First thing", { Status: "Todo" });
  withTask(data, "Second thing", { Status: "Todo" });
  return data;
}

function draw(data: BoardData) {
  return renderWithBoard(<BoardShell initialTask={null} />, data, serving(data).answer);
}

describe("The board for a keyboard and a screen reader", () => {
  test("the pick bar is a toolbar, and only its count is live", async () => {
    await draw(project());
    await card("First thing").getByTestId("card-pick").click();
    const bar = byTestId("pick-bar");
    await expect.element(bar).toHaveAttribute("role", "toolbar");
    await expect.element(byTestId("pick-count")).toHaveAttribute("role", "status");
    expect(bar.element().querySelectorAll("[role=status]")).toHaveLength(1);
  });

  test("the Layout drawer gives the focus back to its button", async () => {
    await draw(project());
    const button = byTestId("card-button");
    await button.click();
    await expect.element(byTestId("card-panel")).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(byTestId("card-panel")).not.toBeInTheDocument();
    await expect.element(button).toHaveFocus();

    await button.click();
    await page.getByRole("button", { name: "Close the layout" }).click();
    await expect.element(byTestId("card-panel")).not.toBeInTheDocument();
    await expect.element(button).toHaveFocus();
  });

  test("a press on Card with its drawer open shuts it, and it stays shut", async () => {
    await draw(project());
    const button = byTestId("card-button");
    await button.click();
    await expect.element(byTestId("card-panel")).toBeVisible();
    await expect.element(button).toHaveAttribute("aria-expanded", "true");

    await pressCardButton();
    await expect.element(byTestId("card-panel")).not.toBeInTheDocument();
    await expect.element(button).toHaveAttribute("aria-expanded", "false");
    await new Promise((r) => setTimeout(r, 100));
    await expect.element(byTestId("card-panel")).not.toBeInTheDocument();

    await button.click();
    await expect.element(byTestId("card-panel")).toBeVisible();
  });

  test("a press on Columns with its drawer open shuts it, on a list", async () => {
    const data = project();
    for (const view of data.views) view.isDefault = false;
    data.views.push({ ...data.views[0], id: crypto.randomUUID(), name: "Rows", kind: "list" });
    data.views.at(-1)!.isDefault = true;
    await draw(data);
    const button = byTestId("card-button");
    await expect.element(button).toHaveTextContent("Columns");
    await button.click();
    await expect.element(byTestId("columns-panel")).toBeVisible();

    await pressCardButton();
    await expect.element(byTestId("columns-panel")).not.toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 100));
    await expect.element(byTestId("columns-panel")).not.toBeInTheDocument();
  });

  test("the task menu is a menu the keys walk, and Escape gives the focus back", async () => {
    await draw(project());
    await card("First thing").click();
    await expect.element(byTestId("task-panel")).toBeVisible();
    const trigger = page.getByRole("button", { name: "Task menu" });
    await trigger.click();
    await expect.element(page.getByRole("menu", { name: "Task menu" })).toBeVisible();
    const items = page.getByRole("menuitem");
    const first = items.first();
    const last = items.last();
    await expect.element(first).toHaveTextContent("Copy link");
    await expect.element(first).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(items.nth(1)).toHaveFocus();
    await userEvent.keyboard("{End}");
    await expect.element(last).toHaveTextContent("Delete task");
    await expect.element(last).toHaveFocus();
    await userEvent.keyboard("{Home}");
    await expect.element(first).toHaveFocus();
    await userEvent.keyboard("{ArrowUp}");
    await expect.element(first).toHaveFocus();

    // Escape closes the menu and leaves the panel open.
    await userEvent.keyboard("{Escape}");
    await expect.element(page.getByRole("menu")).not.toBeInTheDocument();
    await expect.element(trigger).toHaveFocus();
    await expect.element(byTestId("task-panel")).toBeVisible();
  });
});
