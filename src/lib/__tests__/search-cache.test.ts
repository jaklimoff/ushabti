import { afterEach, describe, expect, it, vi } from "vitest";
import { SEARCH_LIMIT, searchCounted, searchTasks, type Searchable } from "../search";

/*
 * A search lowers each task's words once, keyed by the task object, because
 * the board keeps a task nobody touched as the same object. A task that
 * changed is read afresh.
 */

function task(number: number, title: string, description = ""): Searchable {
  return {
    id: `t-${number}`,
    number,
    key: `DP-${number}`,
    title,
    description,
    position: String(number).padStart(5, "0"),
    archivedAt: null,
    updatedAt: "2026-01-01T00:00:00.000Z",
    values: {},
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("the lowered words of a task", () => {
  it("lowers each of 5,000 tasks once, however many words are typed", () => {
    const tasks = Array.from({ length: 5000 }, (_, i) =>
      task(i + 1, `Task Number ${i + 1}`, `A Long Description Of Task ${i + 1}.\nMore Words.`),
    );
    const lower = vi.spyOn(String.prototype, "toLowerCase");

    searchCounted(tasks, "t");
    const first = lower.mock.calls.length;
    expect(first).toBeGreaterThanOrEqual(5000);

    lower.mockClear();
    for (const words of ["ta", "tas", "task", "task n", "task nu"]) searchCounted(tasks, words);
    /* Only the typed words are lowered now, never a task's. */
    expect(lower.mock.calls.length).toBeLessThanOrEqual(5);

    /* A word found only in the descriptions: the line a hit carries is read
       for the drawn hits alone, never for all 5,000. */
    searchCounted(tasks, "more");
    lower.mockClear();
    const rounds = ["more", "more w", "more wo", "more wor", "more words"];
    for (const words of rounds) {
      const { hits, total } = searchCounted(tasks, words);
      expect(total).toBe(5000);
      expect(hits[0].snippet).toBe("More Words.");
    }
    /* The query, and each drawn hit's few lines. */
    expect(lower.mock.calls.length).toBeLessThanOrEqual(rounds.length * (1 + SEARCH_LIMIT * 2));
  });

  it("finds a task renamed elsewhere by its new title and not its old one", () => {
    const one = task(1, "Log in with a passkey");
    const other = task(2, "Write the guide");
    expect(searchTasks([one, other], "passkey").map((h) => h.task.id)).toEqual([one.id]);

    // A read of the board hands a changed task in as a new object.
    const renamed = { ...one, title: "Sign in with a key" };
    expect(searchTasks([renamed, other], "passkey")).toEqual([]);
    expect(searchTasks([renamed, other], "sign in").map((h) => h.task.title)).toEqual([
      "Sign in with a key",
    ]);

    // A task changed in place is read afresh too.
    other.title = "Write the onboarding guide";
    other.description = "Covers the Passkey flow.";
    expect(searchTasks([other], "onboarding").map((h) => h.task.id)).toEqual([other.id]);
    expect(searchTasks([other], "passkey").map((h) => h.snippet)).toEqual([
      "Covers the Passkey flow.",
    ]);
    other.title = "Write the guide";
    expect(searchTasks([other], "onboarding")).toEqual([]);
  });
});
