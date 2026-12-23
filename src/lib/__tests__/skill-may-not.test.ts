import { describe, expect, it } from "vitest";
import { boardOf, fakeBoard as serve, runBoard } from "@/test/fake-board";

/** `board.mjs me` naming the acts an admin switched off, from `/api/agent/me`. */
async function fakeBoard(off: { act: string; words: string }[]) {
  const { url } = await serve(({ url }) => {
    if (url === "/api/agent/me")
      return { agent: { name: "Scribe" }, project: { id: "p1", name: "Demo", key: "T", off } };
    if (url === "/api/projects/p1/board") return boardOf();
    return { ok: true };
  });
  return url;
}

describe("board.mjs me", () => {
  it("prints the acts switched off on its first line", async () => {
    const url = await fakeBoard([
      { act: "delete", words: "delete tasks" },
      { act: "ship", words: "ship releases" },
    ]);
    const { code, out } = await runBoard(url, ["me"]);
    expect(code).toBe(0);
    expect(out.split("\n")[0]).toBe(
      `Scribe on Demo (T) at ${url}; may not delete tasks, ship releases`,
    );
  });

  it("says nothing more when every act is on", async () => {
    const url = await fakeBoard([]);
    const { out } = await runBoard(url, ["me"]);
    expect(out.split("\n")[0]).toBe(`Scribe on Demo (T) at ${url}`);
  });
});
