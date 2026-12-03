import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { describe, expect, test } from "vitest";
import { page } from "vitest/browser";
import { newProject, renderWithBoard, withTask } from "@/test/board";
import { BoardShell } from "./BoardApp";
import { OptionIcon } from "./OptionIcon";

/*
 * About a hundred and twenty icons wait in a chunk of their own. Drawn cold,
 * as a first load does, so the map is not fetched when each test starts:
 * the order of the tests matters, and the board with no icon goes first.
 */

const fetchedIcons = () =>
  performance.getEntriesByType("resource").some((entry) => entry.name.includes("option-icon-map"));

describe("The icons of options", () => {
  test("a board whose options carry no icon never fetches them", async () => {
    const data = newProject();
    withTask(data, "Write the copy", { Priority: "High" });
    await renderWithBoard(<BoardShell initialTask={null} />, data, undefined, { cold: true });
    await expect.element(page.getByTestId("card")).toBeVisible();
    /* Long enough for an idle board to have fetched what it fetches. */
    await new Promise((done) => setTimeout(done, 500));
    expect(fetchedIcons()).toBe(false);
  });

  test("an icon holds its space while it comes, so nothing moves", async () => {
    const host = document.createElement("div");
    host.style.display = "flex";
    host.style.alignItems = "center";
    document.body.append(host);
    const root = createRoot(host);
    flushSync(() =>
      root.render(
        <>
          <OptionIcon name="Star" size={13} />
          <span data-testid="beside">High</span>
        </>,
      ),
    );
    const pending = host.querySelector("[data-icon-pending]");
    expect(pending).not.toBeNull();
    const before = host.querySelector("[data-testid=beside]")!.getBoundingClientRect().left;
    expect(pending!.getBoundingClientRect().width).toBe(13);

    await expect.poll(() => host.querySelector('svg[data-icon="Star"]')).not.toBeNull();
    expect(fetchedIcons()).toBe(true);
    const after = host.querySelector("[data-testid=beside]")!.getBoundingClientRect().left;
    expect(after).toBe(before);
    root.unmount();
    host.remove();
  });

  test("an icon mounted once the icons are here draws at once", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    flushSync(() => root.render(<OptionIcon name="Heart" size={12} />));
    expect(host.querySelector('svg[data-icon="Heart"]')).not.toBeNull();
    expect(host.querySelector("[data-icon-pending]")).toBeNull();
    root.unmount();
    host.remove();
  });
});
