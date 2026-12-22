import { spawn } from "node:child_process";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

/**
 * After another agent took the task, the open run is that agent's: `step`,
 * `finish`, `beat`, `ask` and `pause` say exit 9, as SKILL.md promises, and
 * write nothing. And `set` on a checkbox takes the true and false words and
 * refuses the rest.
 */
const BOARD_MJS = path.resolve(process.cwd(), "examples/skill/ushabti/board.mjs");

type Seen = { method: string; url: string; body: unknown }[];

let server: Server | null = null;
afterEach(() => {
  server?.close();
  server = null;
});

async function fakeBoard(runAgent: string): Promise<{ url: string; seen: Seen }> {
  const seen: Seen = [];
  const answers: Record<string, unknown> = {
    "/api/agent/me": { agent: { id: "u-me", name: "Reis" }, project: { id: "p1" } },
    "/api/projects/p1/board": {
      project: { id: "p1", name: "Demo", key: "T" },
      properties: [{ id: "p-ref", name: "Refined", type: "checkbox", config: {}, options: [] }],
      members: [],
      tasks: [{ id: "t1", key: "T-1", title: "One", values: { "p-ref": true } }],
      runs: [{ id: "r2", taskId: "t1", status: "running", agent: { id: runAgent, name: "Other" } }],
      archived: [],
    },
  };
  server = createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      seen.push({ method: req.method ?? "", url: req.url ?? "", body: raw && JSON.parse(raw) });
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify((req.method === "GET" && answers[req.url ?? ""]) || {}));
    });
  });
  await new Promise<void>((ready) => server!.listen(0, "127.0.0.1", ready));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}`, seen };
}

function run(url: string, args: string[]) {
  return new Promise<{ code: number | null; err: string }>((done) => {
    const child = spawn(process.execPath, [BOARD_MJS, ...args], {
      env: { ...process.env, USHABTI_URL: url, USHABTI_TOKEN: "ush_test" },
    });
    let err = "";
    child.stderr.on("data", (chunk) => (err += chunk));
    const timer = setTimeout(() => child.kill("SIGKILL"), 5000);
    child.on("close", (code) => {
      clearTimeout(timer);
      done({ code, err });
    });
  });
}

const writes = (seen: Seen) => seen.filter((s) => s.method !== "GET");

describe("board.mjs after a take-over by another agent", () => {
  for (const args of [
    ["step", "T-1", "--say", "Tests"],
    ["finish", "T-1"],
    ["beat", "T-1"],
    ["ask", "T-1", "Which one?"],
    ["pause", "T-1"],
  ]) {
    it(`${args[0]} exits 9 and writes nothing`, async () => {
      const { url, seen } = await fakeBoard("u-other");
      const { code, err } = await run(url, args);
      expect(code, err).toBe(9);
      expect(err).toContain("T-1: the open run is Other's now.");
      expect(writes(seen)).toEqual([]);
    });
  }

  it("step on the agent's own run still writes", async () => {
    const { url, seen } = await fakeBoard("u-me");
    const { code, err } = await run(url, ["step", "T-1", "--say", "Tests"]);
    expect(code, err).toBe(0);
    expect(writes(seen)).toEqual([
      { method: "PATCH", url: "/api/runs/r2", body: { step: "Tests" } },
    ]);
  });
});

describe("board.mjs set on a checkbox", () => {
  it("set Refined with an unknown word is refused and changes nothing", async () => {
    const { url, seen } = await fakeBoard("u-me");
    const { code, err } = await run(url, ["set", "T-1", "Refined", "maybe"]);
    expect(code).toBe(1);
    expect(err).toContain("Refined is a checkbox: say true, yes, on, 1 or false, no, off, 0");
    expect(err).toContain("Nothing was written.");
    expect(writes(seen)).toEqual([]);
  });

  for (const [word, value] of [
    ["no", false],
    ["Off", false],
    ["0", false],
    ["yes", true],
    ["TRUE", true],
  ] as const) {
    it(`set Refined ${word} writes ${value}`, async () => {
      const { url, seen } = await fakeBoard("u-me");
      const { code, err } = await run(url, ["set", "T-1", "Refined", word]);
      expect(code, err).toBe(0);
      expect(writes(seen)).toHaveLength(1);
      expect(JSON.stringify(writes(seen)[0].body)).toContain(String(value));
    });
  }
});
