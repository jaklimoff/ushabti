import { describe, expect, it } from "vitest";
import { boardOf, fakeBoard as serve, reply, runBoard } from "@/test/fake-board";

/** `board.mjs prop add` adding a property, against a board that records what was asked. */
async function fakeBoard() {
  const { url, writes } = await serve(({ url, body }) => {
    if (url === "/api/projects/p1/board")
      return boardOf({ properties: [{ id: "s", name: "Status", type: "select", options: [] }] });
    if (url === "/api/agent/me") return;
    const sent = body as { name: string; type: string; options?: string[] };
    return reply(201, {
      property: {
        id: "new",
        name: sent.name,
        type: sent.type,
        options: (sent.options ?? []).map((name) => ({ name })),
      },
    });
  });
  return { url, calls: writes };
}

describe("board.mjs prop add", () => {
  it("adds a select with its options", async () => {
    const { url, calls } = await fakeBoard();
    const result = await runBoard(url, [
      "prop",
      "add",
      "Area",
      "select",
      "--option",
      "API",
      "--option",
      "Web",
    ]);
    expect(result.err).toBe("");
    expect(calls).toEqual([
      {
        method: "POST",
        url: "/api/projects/p1/properties",
        body: { name: "Area", type: "select", options: ["API", "Web"] },
      },
    ]);
    expect(result.out).toContain("Area (select) added: API | Web");
  });

  it("adds a property with no options", async () => {
    const { url, calls } = await fakeBoard();
    const result = await runBoard(url, ["prop", "add", "Notes", "text"]);
    expect(result.err).toBe("");
    expect(calls).toEqual([
      { method: "POST", url: "/api/projects/p1/properties", body: { name: "Notes", type: "text" } },
    ]);
  });

  it("refuses a name the board already has, and sends nothing", async () => {
    const { url, calls } = await fakeBoard();
    const result = await runBoard(url, ["prop", "add", "status", "select"]);
    expect(result.code).not.toBe(0);
    expect(result.err).toContain("already has Status (select)");
    expect(calls).toEqual([]);
  });

  it("is listed in help", async () => {
    const result = await runBoard("http://127.0.0.1:1", ["help"]);
    expect(result.out).toContain('prop add "<name>" <type> [--option "<name>"]...');
  });
});
