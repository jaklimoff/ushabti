import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import type { BoardData } from "@/lib/types";
import { ME, newProject, renderWithBoard, withTask } from "@/test/board";
import { Archive } from "./Archive";

/*
 * An archive row is `memo` and is handed only what holds still for its task,
 * so a read of the board draws again only the rows whose task changed. Each
 * row draws one `TaskLine`, so the lines drawn count the rows drawn.
 */

const drawn = vi.hoisted(() => [] as string[]);
vi.mock("@/components/ui/Layout", async (original) => {
  const real = await original<typeof import("@/components/ui/Layout")>();
  return {
    ...real,
    TaskLine: (props: Parameters<typeof real.TaskLine>[0]) => {
      if (props["data-testid" as keyof typeof props] === "archive-row" && props.taskKey)
        drawn.push(props.taskKey);
      return real.TaskLine(props);
    },
  };
});

beforeEach(() => {
  drawn.length = 0;
});
afterEach(async () => {
  await page.viewport(1440, 900);
});

/** Lets the stream's first read and every write's answer land. */
const settle = () => new Promise((done) => setTimeout(done, 300));

/** A live task and two hundred archived ones. */
function project(): BoardData {
  const data = newProject();
  withTask(data, "Still on the board", { Status: "Todo" });
  const at = Date.now() - 5 * 60_000;
  const tasks = Array.from({ length: 200 }, (_, i) =>
    withTask(data, `Archived number ${i + 1}`, { Status: "Todo" }),
  );
  data.tasks = data.tasks.filter((t) => !tasks.includes(t));
  tasks.forEach((task, i) => {
    data.archived.push({
      id: task.id,
      number: task.number,
      key: task.key,
      title: task.title,
      position: task.position,
      archivedAt: new Date(at - i * 3_600_000).toISOString(),
      shippedIn: null,
    });
  });
  return data;
}

describe("on an archive of two hundred tasks", () => {
  test("a change on the board draws no archive row whose task did not change", async () => {
    const data = project();
    const { ring, sent } = await renderWithBoard(
      <Archive initial={structuredClone(data)} deleted={[]} user={ME} />,
      data,
    );
    await expect
      .element(page.getByTestId("archive-row").filter({ hasText: "Archived number 1" }).first())
      .toBeVisible();
    await settle();
    drawn.length = 0;

    // Somebody renames the live task: no archive row is about it.
    const reads = () => sent("GET", /\/board$/).length;
    const before = reads();
    data.tasks[0].title = "Renamed on the board";
    ring(data.tasks[0].id);
    await expect.poll(reads).toBeGreaterThan(before);
    await settle();
    expect(drawn).toEqual([]);

    // Somebody renames one archived task: its row, and only its row.
    data.archived[7].title = "Renamed in the drawer";
    ring(data.archived[7].id);
    await expect
      .element(page.getByTestId("archive-row").filter({ hasText: "Renamed in the drawer" }))
      .toBeInTheDocument();
    await settle();
    expect(new Set(drawn)).toEqual(new Set([data.archived[7].key]));
  });

  test.each([
    [1440, 900],
    [390, 844],
  ])("at %i wide, a row off screen is guessed at the height it draws", async (width, height) => {
    await page.viewport(width, height);
    const data = project();
    await renderWithBoard(<Archive initial={structuredClone(data)} deleted={[]} user={ME} />, data);
    await expect.element(page.getByTestId("archive-row").first()).toBeVisible();
    const rows = [...document.querySelectorAll<HTMLElement>('[data-testid="archive-row"]')];
    const far = rows[rows.length - 1];
    expect(getComputedStyle(far).contentVisibility).toBe("auto");
    expect(far.getBoundingClientRect().top).toBeGreaterThan(window.innerHeight * 3);
    /* A row off screen stands at the guess; drawn, it stands at its height.
       The two are one number, so a row coming in moves nothing below it. */
    for (const row of [rows[1], far]) {
      const guessed = row.getBoundingClientRect().height;
      row.style.contentVisibility = "visible";
      const drawnAt = row.getBoundingClientRect().height;
      row.style.contentVisibility = "";
      expect(guessed).toBe(drawnAt);
    }
  });
});
