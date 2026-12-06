import { spawn } from "node:child_process";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

/** `board.mjs list` prints every task, under the column the board draws it in. */
const BOARD_MJS = path.resolve(process.cwd(), "examples/skill/ushabti/board.mjs");

const plain = { startAt: null, targetAt: null, shippedAt: null, note: null };
const PROPERTIES = [
  {
    id: "p-status",
    name: "Status",
    type: "select",
    options: [
      { id: "o-todo", name: "Todo", ...plain },
      { id: "o-done", name: "Done", ...plain },
    ],
  },
  { id: "p-who", name: "Assignee", type: "person", options: [] },
  { id: "p-ok", name: "Reviewed", type: "checkbox", options: [] },
];

const task = (n: number, values: Record<string, unknown>) => ({
  id: `t${n}`,
  key: `T-${n}`,
  title: `Task ${n}`,
  values,
});
const TASKS = [
  task(1, { "p-status": "o-todo", "p-who": "u-ada", "p-ok": true }),
  task(2, { "p-status": "o-done", "p-who": "u-bo", "p-ok": false }),
  task(3, { "p-who": "u-gone" }),
  task(4, { "p-status": "o-lost", "p-who": "u-nobody-knows" }),
];

type View = { kind: string; groupById: string | null; isDefault?: boolean };

function boardOf(views: View[], runs: unknown[] = []) {
  return {
    project: { id: "p1", name: "Demo", key: "T" },
    properties: PROPERTIES,
    members: [
      { id: "u-ada", name: "Ada" },
      { id: "u-bo", name: "Bo" },
      { id: "u-cy", name: "Cy" },
    ],
    former: [{ id: "u-gone", name: "Dee" }],
    views: views.map((v, i) => ({ id: `v${i}`, name: `View ${i}`, isDefault: false, ...v })),
    tasks: TASKS,
    runs,
  };
}

let server: Server | null = null;
afterEach(() => {
  server?.close();
  server = null;
});

async function run(board: unknown, ...args: string[]) {
  server = createServer((req, res) => {
    req.resume();
    req.on("end", () => {
      const body =
        req.url === "/api/agent/me"
          ? { agent: { name: "Scribe" }, project: { id: "p1" } }
          : req.url === "/api/projects/p1/board"
            ? board
            : {};
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(body));
    });
  });
  await new Promise<void>((ready) => server!.listen(0, "127.0.0.1", ready));
  const { port } = server.address() as AddressInfo;
  return new Promise<{ code: number | null; out: string }>((done) => {
    const child = spawn(process.execPath, [BOARD_MJS, "list", ...args], {
      env: { ...process.env, USHABTI_URL: `http://127.0.0.1:${port}`, USHABTI_TOKEN: "ush_test" },
    });
    let out = "";
    child.stdout.on("data", (chunk) => (out += chunk));
    child.on("close", (code) => done({ code, out }));
  });
}

/** The heads and the keys, in the order printed. */
const shape = (out: string) =>
  out
    .split("\n")
    .filter(Boolean)
    .map((line) => (line.startsWith("  ") ? line.trim().split(/\s+/)[0] : line));

describe("board.mjs list", () => {
  it("prints a select board by option, and a task on no known option under none", async () => {
    const { code, out } = await run(boardOf([{ kind: "board", groupById: "p-status" }]));
    expect(code).toBe(0);
    expect(shape(out)).toEqual([
      "TODO (1)",
      "T-1",
      "DONE (1)",
      "T-2",
      "NO STATUS (2)",
      "T-3",
      "T-4",
    ]);
  });

  it("prints a person board by member, then former member, then nobody", async () => {
    const { code, out } = await run(boardOf([{ kind: "board", groupById: "p-who" }]));
    expect(code).toBe(0);
    expect(shape(out)).toEqual([
      "ADA (1)",
      "T-1",
      "BO (1)",
      "T-2",
      "DEE (LEFT) (1)",
      "T-3",
      "UNASSIGNED (1)",
      "T-4",
    ]);
    expect(out).toContain("Dee (left)");
  });

  it("prints a checkbox board as ticked and not ticked", async () => {
    const { code, out } = await run(boardOf([{ kind: "roadmap", groupById: "p-ok" }]));
    expect(code).toBe(0);
    expect(shape(out)).toEqual(["REVIEWED (1)", "T-1", "NOT REVIEWED (3)", "T-2", "T-3", "T-4"]);
  });

  it("reads the main view when it groups, else the first board or roadmap", async () => {
    const main = await run(
      boardOf([
        { kind: "board", groupById: "p-status" },
        { kind: "board", groupById: "p-ok", isDefault: true },
      ]),
    );
    expect(shape(main.out)[0]).toBe("REVIEWED (1)");

    const first = await run(
      boardOf([
        { kind: "timeline", groupById: "p-ok", isDefault: true },
        { kind: "list", groupById: "p-ok" },
        { kind: "board", groupById: "p-who" },
      ]),
    );
    expect(shape(first.out)[0]).toBe("ADA (1)");
  });

  it("never reads the grouping of a timeline or a list", async () => {
    const { code, out } = await run(
      boardOf([
        { kind: "timeline", groupById: "p-status", isDefault: true },
        { kind: "list", groupById: "p-who" },
      ]),
    );
    expect(code).toBe(0);
    expect(shape(out)).toEqual(["T-1", "T-2", "T-3", "T-4"]);
  });

  it("narrows to the held or the free tasks", async () => {
    const runs = [{ taskId: "t1", agent: { name: "Scribe" }, step: "", goal: "" }];
    const views = [{ kind: "board", groupById: "p-who" }];
    expect(shape((await run(boardOf(views, runs), "--held")).out)).toEqual(["ADA (1)", "T-1"]);
    expect(shape((await run(boardOf(views, runs), "--free")).out)).toEqual([
      "BO (1)",
      "T-2",
      "DEE (LEFT) (1)",
      "T-3",
      "UNASSIGNED (1)",
      "T-4",
    ]);
  });
});
