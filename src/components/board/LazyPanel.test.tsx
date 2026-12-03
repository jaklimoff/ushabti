import { afterEach, describe, expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import { newProject, renderWithBoard, withTask } from "@/test/board";
import { BoardShell } from "./BoardApp";
import { loaded, warmTaskPanel } from "./warm";

/*
 * The task panel is not in a board's first load. These draw the board cold,
 * as a first load does, so each file starts with the panel not fetched yet.
 */

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("The task panel on a first load", () => {
  test("an idle board fetches it, and a card under the pointer does too", async () => {
    /* The idle callback is held, so only the hover can fetch the panel. */
    const asked: Array<() => void> = [];
    vi.stubGlobal("requestIdleCallback", (run: () => void) => asked.push(run));
    vi.stubGlobal("cancelIdleCallback", () => {});
    const data = newProject();
    withTask(data, "Write the copy");
    await renderWithBoard(<BoardShell initialTask={null} />, data, undefined, { cold: true });

    expect(asked).toEqual([warmTaskPanel]);
    expect(loaded.taskPanel).toBeUndefined();

    await page.getByTestId("card").first().hover();
    await expect.poll(() => loaded.taskPanel).toBeDefined();
  });
});
