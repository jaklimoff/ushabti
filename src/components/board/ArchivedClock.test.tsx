import { afterEach, describe, expect, test, vi } from "vitest";
import { detailOf, newProject, renderWithBoard, withTask, type Answer } from "@/test/board";
import type { BoardData, TaskDTO } from "@/lib/types";
import { BoardShell } from "./BoardApp";

/*
 * The clock of an open archived task. The panel is a long component, so a
 * tick of the "Archived … ago" words must draw those words and nothing else.
 * Of the board, only the panel asks `useMenu`, so its calls count the
 * panel's draws.
 */

const panel = vi.hoisted(() => ({ draws: 0 }));
vi.mock("@/components/ui/useMenu", async (original) => {
  const real = await original<typeof import("@/components/ui/useMenu")>();
  return {
    ...real,
    useMenu: ((...args: Parameters<typeof real.useMenu>) => {
      panel.draws++;
      return real.useMenu(...args);
    }) as typeof real.useMenu,
  };
});

/* `expect.element` waits on the faked interval, so a wait here runs on
   `setTimeout`, which the test leaves real. */
const textOf = (id: string) => document.querySelector(`[data-testid="${id}"]`)?.textContent ?? "";
async function says(id: string, words: string) {
  for (let tries = 0; tries < 100 && !textOf(id).includes(words); tries++) {
    await new Promise((done) => setTimeout(done, 50));
  }
  expect(textOf(id)).toContain(words);
}

afterEach(() => {
  vi.useRealTimers();
});

/** The task, moved off the board onto the archived list, as `ago` ms ago. */
function archived(data: BoardData, task: TaskDTO, ago: number): TaskDTO {
  const archivedAt = new Date(Date.now() - ago).toISOString();
  data.tasks = data.tasks.filter((t) => t.id !== task.id);
  data.archived.push({
    id: task.id,
    number: task.number,
    key: task.key,
    title: task.title,
    position: task.position,
    archivedAt,
    shippedIn: null,
  });
  return { ...task, archivedAt };
}

function serve(data: BoardData, task: TaskDTO): Answer {
  return ({ method, path }) => {
    if (method !== "GET") return;
    if (path.endsWith("/board")) return { body: data };
    if (path === `/api/tasks/${task.id}`) return { body: { task: detailOf(task) } };
  };
}

describe("An open archived task's clock", () => {
  test("draws its own words, turns just now into 1 minute ago, and the stamp moves on its own", async () => {
    /* Only the interval and the date are faked: the panel's reads and the
       test's own waits run on `setTimeout`. */
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    const data = newProject();
    const live = withTask(data, "Old work", { Status: "Done" });
    live.updatedAt = new Date(Date.now() - 2 * 60_000 - 50_000).toISOString();
    const task = archived(data, live, 50_000);
    await renderWithBoard(<BoardShell initialTask={task.key} />, data, serve(data, task));

    await says("archived-row", "Archived just now");
    await says("task-changed", "changed 2 minutes ago");
    // The panel's own reads settle before the clock is counted.
    await new Promise((done) => setTimeout(done, 300));

    const before = panel.draws;
    for (let second = 0; second < 5; second++) await vi.advanceTimersByTimeAsync(1000);
    expect(panel.draws).toBe(before);
    await says("archived-row", "Archived just now");

    // Past the minute, the next quarter of one says so, with no reload.
    await vi.advanceTimersByTimeAsync(10_000);
    await says("archived-row", "Archived 1 minute ago");
    await says("task-changed", "changed 3 minutes ago");
    expect(panel.draws).toBe(before);
  });
});
