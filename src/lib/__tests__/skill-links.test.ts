import { describe, expect, it } from "vitest";
import { boardOf, fakeBoard as serve, runBoard } from "@/test/fake-board";

/**
 * `board.mjs` writing and reading a Link property, against a board that
 * remembers what was put and answers it back.
 */
const PR = "https://github.com/acme/shop/pull/12";
const OTHER = "https://github.com/acme/shop/pull/13";

async function fakeBoard(links: string[]) {
  let held = links;
  const { url, writes } = await serve(({ method, url, body }) => {
    if (url === "/api/projects/p1/board")
      return boardOf({
        properties: [{ id: "p-prs", name: "Pull requests", type: "link", options: [] }],
        tasks: [{ id: "t1", key: "T-1", values: { "p-prs": held } }],
      });
    if (url === "/api/tasks/t1")
      return {
        task: {
          title: "Ship it",
          description: "",
          values: { "p-prs": held },
          checklist: [],
          comments: [],
        },
      };
    if (method === "PUT" && url === "/api/tasks/t1/values/p-prs") {
      held = (body as { value: string[] }).value;
      return { value: held };
    }
  });
  return { url, puts: () => writes.map((c) => (c.body as { value: string[] }).value) };
}

describe("board.mjs and a Link property", () => {
  it("set replaces the list with the links it is given", async () => {
    const { url, puts } = await fakeBoard(["https://example.org/old"]);
    const result = await runBoard(url, ["set", "T-1", "Pull requests", `${PR}, ${OTHER}`]);
    expect(result.err).toBe("");
    expect(puts()).toEqual([[PR, OTHER]]);
  });

  it("set none empties the list", async () => {
    const { url, puts } = await fakeBoard([PR]);
    await runBoard(url, ["set", "T-1", "Pull requests", "none"]);
    expect(puts()).toEqual([[]]);
  });

  it("--add keeps the links already there", async () => {
    const { url, puts } = await fakeBoard([PR]);
    const result = await runBoard(url, ["set", "T-1", "Pull requests", "--add", OTHER]);
    expect(result.err).toBe("");
    expect(puts()).toEqual([[PR, OTHER]]);
  });

  it("task prints each link whole, on a line of its own", async () => {
    const { url } = await fakeBoard([PR, OTHER]);
    const result = await runBoard(url, ["task", "T-1"]);
    expect(result.out).toContain(`  Pull requests:\n    ${PR}\n    ${OTHER}\n`);
  });
});
