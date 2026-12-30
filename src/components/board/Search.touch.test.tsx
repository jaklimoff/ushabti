import { afterEach, describe, expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { newProject, renderWithBoard, withTask } from "@/test/board";
import { BoardShell } from "./BoardApp";

/*
 * A page with no hover has no keyboard to read keys off, so the search draws
 * no key hints there: not the "/" on the button, not the `esc` in the box and
 * not the move, open and close hints in the palette's foot. The foot keeps its
 * sentence, and goes while something is typed. `Search.test.tsx` draws the
 * same screens with hover, where every hint stays.
 *
 * This file runs in a page made with touch, which answers `(hover: none)` as
 * a phone does, and no other kind of file lands in such a page.
 */

afterEach(async () => {
  await page.viewport(1440, 900);
});

const drawn = (el: Element | null) => !!el && getComputedStyle(el).display !== "none";

describe("Search under a finger", () => {
  for (const width of [390, 1024]) {
    test(`draws no key hints, at ${width} px`, async () => {
      await page.viewport(width, 800);
      expect(matchMedia("(hover: none)").matches).toBe(true);
      const data = newProject();
      withTask(data, "Aardvark", { Status: "Todo" });
      await renderWithBoard(<BoardShell initialTask={null} />, data);

      const button = page.getByTestId("search-button");
      await expect.element(button).toBeVisible();
      expect(drawn(button.element().querySelector("[aria-hidden]"))).toBe(false);
      await expect.element(button.getByText("Find a task")).toBeVisible();

      await button.click();
      const box = page.getByTestId("search-box");
      await expect.element(box).toBeVisible();
      /* No cap is drawn anywhere in the palette. */
      const dialog = box.element().closest("[role=dialog]") ?? document.body;
      const caps = [...dialog.querySelectorAll("span[aria-hidden]")].filter(
        (el) => /^(esc|↑|↓|↵)$/.test(el.textContent?.trim() ?? "") && drawn(el),
      );
      expect(caps.map((el) => el.textContent)).toEqual([]);

      const foot = page.getByTestId("search-foot");
      await expect.element(foot).toBeVisible();
      expect(foot.element().textContent).toContain("Type to search this project");
      expect((foot.element() as HTMLElement).innerText.trim()).toBe("Type to search this project");

      /* While something is typed, the foot has nothing left to say. */
      await userEvent.keyboard("Aard");
      await expect.poll(() => drawn(foot.element())).toBe(false);

      /* The keys still work: Escape closes the palette. */
      await userEvent.keyboard("{Escape}");
      await expect.element(box).not.toBeInTheDocument();
    });
  }
});
