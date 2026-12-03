import { afterEach, describe, expect, test } from "vitest";
import { cleanup } from "vitest-browser-react";
import { page, userEvent } from "vitest/browser";
import { newProject, renderWithBoard, withTask } from "@/test/board";
import { BoardShell } from "./BoardApp";

/*
 * A column drag draws its order at once and clears it when its write is
 * answered. The answer used to clear whatever was drawn then, so a card
 * lifted while the column's write was out lost its drag and its drop wrote
 * nothing.
 */

const OPTION = /^\/api\/options\/[0-9a-f-]+$/;
const byTestId = (id: string) => page.getByTestId(id);
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

afterEach(() => cleanup());

describe("a column drag", () => {
  test("clears only its own preview when its write is answered", async () => {
    const data = newProject();
    withTask(data, "Beetle", { Status: "Todo" });
    let release = () => {};
    const held = new Promise<void>((done) => (release = done));
    const { sent } = await renderWithBoard(
      <BoardShell initialTask={null} />,
      data,
      () => undefined,
      { hold: (asked) => (asked.method === "PATCH" && OPTION.test(asked.path) ? held : undefined) },
    );
    const card = byTestId("card").filter({ hasText: "Beetle" });
    await expect.element(card).toBeVisible();

    // The Done column goes one to the left, and its write is held.
    const grip = page.getByRole("button", { name: "Reorder the column Done" });
    (grip.element() as HTMLElement).focus();
    await userEvent.keyboard(" ");
    await pause(100);
    await userEvent.keyboard("{ArrowLeft}");
    await pause(100);
    await userEvent.keyboard(" ");
    await expect.poll(() => sent("PATCH", OPTION).length).toBe(1);

    // A card is lifted before the column's answer comes, once the column's
    // drop has handed the focus back to its grip.
    await pause(300);
    (card.element() as HTMLElement).focus();
    await userEvent.keyboard(" ");
    await pause(150);
    await expect.element(byTestId("card-overlay")).toBeInTheDocument();
    release();
    await pause(200);

    // The answer cleared nothing of the card's drag, so its drop writes.
    await userEvent.keyboard("{ArrowRight}");
    const next = byTestId("column").filter({
      has: byTestId("column-name").filter({ hasText: /^In Progress$/ }),
    });
    await expect.poll(() => next.getByTestId("card").elements().length).toBe(1);
    await userEvent.keyboard(" ");
    await expect.poll(() => sent("POST", /\/move$/).length).toBe(1);
  });
});
