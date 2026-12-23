import { describe, expect, it } from "vitest";
import { boardOf, fakeBoard as serve, runBoard } from "@/test/fake-board";

/**
 * `board.mjs` writing and reading a Tasks property by key, against a board that
 * remembers what was put and answers it back.
 */
const DUP = { id: "p-dup", name: "Duplicate of", type: "relation", options: [], config: {} };
const NAMED = { ...DUP, config: { reverseName: "Duplicated by" } };

async function fakeBoard(held: string[], property = DUP) {
  const { url, writes } = await serve(({ method, url, body }) => {
    if (url === "/api/projects/p1/board")
      return boardOf({
        properties: [property],
        tasks: [
          { id: "t1", key: "T-1", title: "One", values: { "p-dup": held } },
          { id: "t3", key: "T-3", title: "Three", values: {} },
          { id: "t7", key: "T-7", title: "Seven", values: {} },
        ],
        archived: [{ id: "t9", key: "T-9", title: "Nine" }],
      });
    if (url === "/api/tasks/t1" || url === "/api/tasks/t3") {
      const one = url.endsWith("t1");
      return {
        task: {
          title: one ? "One" : "Three",
          description: "",
          values: one ? { "p-dup": held } : {},
          pointedBy: one
            ? []
            : [
                {
                  propertyId: "p-dup",
                  tasks: [
                    { id: "t1", key: "T-1", title: "One", archived: false },
                    { id: "t9", key: "T-9", title: "Nine", archived: true },
                  ],
                },
              ],
          checklist: [],
          comments: [],
        },
      };
    }
    if (method === "PUT" && url === "/api/tasks/t1/values/p-dup") {
      held = (body as { value: string[] }).value;
      return { value: held };
    }
  });
  return { url, puts: () => writes.map((w) => (w.body as { value: string[] }).value) };
}

describe("board.mjs and a Tasks property", () => {
  it("set writes the tasks two keys name, in any case", async () => {
    const { url, puts } = await fakeBoard([]);
    const result = await runBoard(url, ["set", "T-1", "Duplicate of", "t-3, T-7"]);
    expect(result.err).toBe("");
    expect(puts()).toEqual([["t3", "t7"]]);
    expect(result.out).toContain("T-1: Duplicate of = T-3, T-7");
  });

  it("an empty value clears it", async () => {
    const { url, puts } = await fakeBoard(["t3"]);
    const result = await runBoard(url, ["set", "T-1", "Duplicate of", ""]);
    expect(result.err).toBe("");
    expect(puts()).toEqual([[]]);
  });

  it("--add keeps the tasks already there", async () => {
    const { url, puts } = await fakeBoard(["t3"]);
    await runBoard(url, ["set", "T-1", "Duplicate of", "--add", "T-9"]);
    expect(puts()).toEqual([["t3", "t9"]]);
  });

  it("an unknown key fails with a sentence naming it, and writes nothing", async () => {
    const { url, puts } = await fakeBoard(["t3"]);
    const result = await runBoard(url, ["set", "T-1", "Duplicate of", "T-3, t-42"]);
    expect(result.code).not.toBe(0);
    expect(result.err).toContain("No task T-42 on this board");
    expect(puts()).toEqual([]);
  });

  it("task prints the value as keys, an archived one marked", async () => {
    const { url } = await fakeBoard(["t3", "t9"]);
    const result = await runBoard(url, ["task", "T-1"]);
    expect(result.out).toContain("  Duplicate of: T-3, T-9 (archived)\n");
  });

  it("task prints the other side under its reverse name", async () => {
    const { url } = await fakeBoard([], NAMED);
    const result = await runBoard(url, ["task", "T-3"]);
    expect(result.out).toContain("  Duplicated by: T-1 One, T-9 (archived) Nine\n");
  });
});
