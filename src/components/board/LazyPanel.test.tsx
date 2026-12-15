import { afterEach, describe, expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import { newProject, renderWithBoard, withTask } from "@/test/board";
import { BoardShell } from "./BoardApp";
import { loaded, loadSearchPalette } from "./warm";

/*
 * The task panel is not in a board's first load. These draw the board cold,
 * as a first load does, so each test starts with the panel not fetched yet.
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

    expect(asked).toHaveLength(1);
    expect(loaded.taskPanel).toBeUndefined();

    await page.getByTestId("card").first().hover();
    await expect.poll(() => loaded.taskPanel).toBeDefined();
  });

  test("the palette comes on the idle moment after the panel's, then the rest", async () => {
    const asked: Array<() => void> = [];
    vi.stubGlobal("requestIdleCallback", (run: () => void) => asked.push(run));
    vi.stubGlobal("cancelIdleCallback", () => {});
    await renderWithBoard(<BoardShell initialTask={null} />, newProject(), undefined, {
      cold: true,
    });

    expect(asked).toHaveLength(1);
    asked[0]();
    await expect.poll(() => loaded.taskPanel).toBeDefined();
    expect(loaded.searchPalette).toBeUndefined();
    expect(asked).toHaveLength(2);
    asked[1]();
    await expect.poll(() => loaded.searchPalette).toBeDefined();
    expect(loaded.pickBar).toBeUndefined();
    asked[2]();
    await expect.poll(() => loaded.pickBar).toBeDefined();
    asked[3]();
    await expect.poll(() => loaded.filterPanels).toBeDefined();
    expect(asked).toHaveLength(4);
  });

  test("a part already here waits for no idle moment", async () => {
    const asked: Array<() => void> = [];
    vi.stubGlobal("requestIdleCallback", (run: () => void) => asked.push(run));
    vi.stubGlobal("cancelIdleCallback", () => {});
    await renderWithBoard(<BoardShell initialTask={null} />, newProject(), undefined, {
      cold: true,
    });
    /* The palette came on a press before the panel's moment. */
    await loadSearchPalette();

    asked[0]();
    await expect.poll(() => loaded.taskPanel).toBeDefined();
    expect(asked).toHaveLength(2);
    asked[1]();
    await expect.poll(() => loaded.pickBar).toBeDefined();
    asked[2]();
    await expect.poll(() => loaded.filterPanels).toBeDefined();
    expect(asked).toHaveLength(3);
  });
});
