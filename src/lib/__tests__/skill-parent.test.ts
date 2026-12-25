import { describe, expect, it } from "vitest";
import { boardOf, fakeBoard as serve, runBoard } from "@/test/fake-board";

/**
 * `board.mjs` making a task part of another, taking it out again, and printing
 * both sides, against a board that records what was asked.
 */
const row = (id: string, key: string, title: string, over = false) => ({ id, key, title, over });

const task = (title: string, parent: unknown, children: unknown[]) => ({
  task: {
    title,
    description: "",
    values: {},
    checklist: [],
    comments: [],
    links: { blockedBy: [], blocks: [] },
    parent,
    children,
  },
});

async function fakeBoard() {
  const { url, writes } = await serve(({ method, url }) => {
    if (url === "/api/projects/p1/board")
      return boardOf({
        tasks: [
          { id: "t1", key: "T-1", values: {} },
          { id: "t2", key: "T-2", values: {} },
        ],
      });
    if (method === "GET" && url === "/api/tasks/t1")
      return task("Ship it", row("t9", "T-9", "The epic"), []);
    if (method === "GET" && url === "/api/tasks/t2")
      return task("The whole", null, [
        row("t3", "T-3", "First part", true),
        row("t4", "T-4", "Second part"),
      ]);
    if (method !== "GET") return { ok: true };
  });
  return { url, calls: writes };
}

describe("board.mjs and a parent", () => {
  it("parent makes the first task part of the second", async () => {
    const { url, calls } = await fakeBoard();
    const result = await runBoard(url, ["parent", "T-1", "T-2"]);
    expect(result.err).toBe("");
    expect(calls).toEqual([
      { method: "PUT", url: "/api/tasks/t1/parent", body: { parentId: "t2" } },
    ]);
    expect(result.out).toContain("T-1 is part of T-2");
  });

  it("unparent takes the task out of its parent", async () => {
    const { url, calls } = await fakeBoard();
    const result = await runBoard(url, ["unparent", "T-1"]);
    expect(result.err).toBe("");
    expect(calls).toEqual([{ method: "DELETE", url: "/api/tasks/t1/parent", body: null }]);
  });

  it("task prints the parent of a part", async () => {
    const { url } = await fakeBoard();
    const result = await runBoard(url, ["task", "T-1"]);
    expect(result.out).toContain("  Parent: T-9 The epic\n");
  });

  it("task prints the children, an over one said to be over", async () => {
    const { url } = await fakeBoard();
    const result = await runBoard(url, ["task", "T-2"]);
    expect(result.out).toContain("  Children: T-3 (over) First part, T-4 Second part\n");
  });
});
