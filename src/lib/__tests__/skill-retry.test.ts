import { describe, expect, it } from "vitest";
import { fakeBoard as serve, runBoard } from "@/test/fake-board";

/**
 * `board.mjs` against a board that cuts the connection after the answer
 * began, which is what Node's fetch reports as "terminated".
 */
const ME = { agent: { name: "Scribe" }, project: { id: "p1" } };
const BOARD = {
  project: { id: "p1", name: "Demo", key: "T" },
  tasks: [{ id: "t1", key: "T-1" }],
  runs: [],
  archived: [],
};

type Seen = { method: string; url: string }[];

/** A board whose `cut` requests lose their connection halfway through the answer. */
async function fakeBoard(cut: (seen: Seen) => boolean): Promise<{ url: string; seen: Seen }> {
  const { url, calls } = await serve((asked, res) => {
    if (cut(calls)) {
      res.writeHead(200, { "Content-Type": "application/json", "Content-Length": "100" });
      res.write('{"half":', () => res.socket?.destroy());
      return res;
    }
    return asked.url === "/api/agent/me" ? ME : asked.url === "/api/projects/p1/board" ? BOARD : {};
  });
  return { url, seen: calls };
}

const count = (seen: Seen, method: string, url: string) =>
  seen.filter((s) => s.method === method && s.url === url).length;

describe("board.mjs on a dropped connection", () => {
  it("reads once more and succeeds", async () => {
    const { url, seen } = await fakeBoard((s) => count(s, "GET", "/api/agent/me") === 1);
    const result = await runBoard(url, ["me"]);
    expect(result.err).toBe("");
    expect(result.code).toBe(0);
    expect(result.out).toContain("Scribe on Demo (T)");
    expect(count(seen, "GET", "/api/agent/me")).toBe(2);
  });

  it("reads only once more, then says why", async () => {
    const { url, seen } = await fakeBoard((s) => s.at(-1)?.url === "/api/agent/me");
    const result = await runBoard(url, ["me"]);
    expect(result.code).toBe(1);
    expect(result.err).toContain("did not answer: terminated");
    expect(count(seen, "GET", "/api/agent/me")).toBe(2);
  });

  it("never sends a write twice", async () => {
    const { url, seen } = await fakeBoard((s) => s.at(-1)?.method === "POST");
    const result = await runBoard(url, ["comment", "T-1", "the tests pass"]);
    expect(result.code).toBe(1);
    expect(result.err).toContain("did not answer: terminated");
    expect(count(seen, "POST", "/api/tasks/t1/comments")).toBe(1);
  });
});
