import { spawn } from "node:child_process";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

/** `board.mjs set` says what a change of type took away. */
const BOARD_MJS = path.resolve(process.cwd(), "examples/skill/ushabti/board.mjs");

const plain = { startAt: null, targetAt: null, shippedAt: null, note: null };
const BOARD = {
  project: { id: "p1", name: "Demo", key: "T" },
  properties: [
    {
      id: "p-type",
      name: "Type",
      type: "select",
      config: {},
      options: [
        { id: "o-bug", name: "Bug", ...plain },
        { id: "o-story", name: "Story", ...plain },
      ],
    },
  ],
  members: [],
  tasks: [{ id: "t1", key: "T-1", title: "One", values: { "p-type": "o-bug" } }],
  runs: [],
};

let server: Server | null = null;
afterEach(() => {
  server?.close();
  server = null;
});

async function run(dropped: { taskId: string; propertyId: string; name: string }[]) {
  server = createServer((req, res) => {
    req.resume();
    req.on("end", () => {
      const body =
        req.url === "/api/agent/me"
          ? { agent: { name: "Scribe" }, project: { id: "p1" } }
          : req.url === "/api/projects/p1/board"
            ? BOARD
            : req.url === "/api/tasks/t1/values/p-type"
              ? { value: "o-story", dropped }
              : {};
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(body));
    });
  });
  await new Promise<void>((ready) => server!.listen(0, "127.0.0.1", ready));
  const { port } = server.address() as AddressInfo;
  return new Promise<{ code: number | null; out: string }>((done) => {
    const child = spawn(process.execPath, [BOARD_MJS, "set", "T-1", "Type", "Story"], {
      env: { ...process.env, USHABTI_URL: `http://127.0.0.1:${port}`, USHABTI_TOKEN: "ush_test" },
    });
    let out = "";
    child.stdout.on("data", (chunk) => (out += chunk));
    child.on("close", (code) => done({ code, out }));
  });
}

describe("board.mjs set", () => {
  it("prints the values the change dropped", async () => {
    const { code, out } = await run([
      { taskId: "t1", propertyId: "p-sev", name: "Severity" },
      { taskId: "t1", propertyId: "p-repro", name: "Repro" },
    ]);
    expect(code).toBe(0);
    expect(out).toContain("T-1: Type = Story");
    expect(out).toContain("T-1: dropped Severity, Repro (no longer shown)");
  });

  it("prints nothing more when nothing went", async () => {
    const { code, out } = await run([]);
    expect(code).toBe(0);
    expect(out).not.toContain("dropped");
  });
});

/*
 * A word the skill cannot read is refused before anything goes out. Each case
 * answers every request, records it, and expects no write: a NaN went out as
 * null, which the board reads as a clear, and a flag nobody read was lost.
 */
type Seen = { method: string; url: string; body: unknown }[];

const FULL = {
  project: { id: "p1", name: "Demo", key: "T" },
  properties: [
    { id: "p-est", name: "Estimate", type: "number", config: {}, options: [] },
    { id: "p-pr", name: "Pull requests", type: "link", config: {}, options: [] },
    { id: "p-who", name: "Assignee", type: "person", config: {}, options: [] },
  ],
  views: [],
  members: [{ id: "u-ada", name: "Ada" }],
  former: [{ id: "u-dee", name: "Dee" }],
  tasks: [
    {
      id: "t1",
      key: "T-1",
      title: "One",
      values: { "p-est": 3, "p-pr": ["https://x/pull/1", "https://x/pull/2"], "p-who": "u-dee" },
    },
  ],
  runs: [],
  archived: [],
};

const DETAIL = {
  task: {
    ...FULL.tasks[0],
    description: "",
    checklist: [],
    comments: [],
    activity: [],
    links: { blockedBy: [], blocks: [] },
    children: [],
  },
};

async function cli(args: string[]) {
  const seen: Seen = [];
  server = createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      seen.push({ method: req.method ?? "", url: req.url ?? "", body: raw && JSON.parse(raw) });
      const body =
        req.url === "/api/agent/me"
          ? { agent: { id: "a1", name: "Scribe" }, project: { id: "p1" } }
          : req.url === "/api/projects/p1/board"
            ? FULL
            : req.url === "/api/tasks/t1"
              ? DETAIL
              : {};
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(body));
    });
  });
  await new Promise<void>((ready) => server!.listen(0, "127.0.0.1", ready));
  const { port } = server.address() as AddressInfo;
  const result = await new Promise<{ code: number | null; out: string; err: string }>((done) => {
    const child = spawn(process.execPath, [BOARD_MJS, ...args], {
      env: { ...process.env, USHABTI_URL: `http://127.0.0.1:${port}`, USHABTI_TOKEN: "ush_test" },
    });
    let out = "";
    let err = "";
    child.stdout.on("data", (chunk) => (out += chunk));
    child.stderr.on("data", (chunk) => (err += chunk));
    child.on("close", (code) => done({ code, out, err }));
  });
  const writes = seen.filter((s) => s.method !== "GET");
  return { ...result, seen, writes };
}

describe("board.mjs refuses what it cannot read", () => {
  it("set with a number value that is not a number fails and writes nothing", async () => {
    const { code, err, out, writes } = await cli(["set", "T-1", "Estimate", "abc"]);
    expect(code).toBe(1);
    expect(err).toContain('Estimate takes a number, and "abc" is not one. Nothing was written.');
    expect(out).not.toContain("NaN");
    expect(writes).toEqual([]);
  });

  it("set with a number still writes the number", async () => {
    const { code, writes } = await cli(["set", "T-1", "Estimate", "2.5"]);
    expect(code).toBe(0);
    expect(writes).toEqual([
      { method: "PUT", url: "/api/tasks/t1/values/p-est", body: { value: 2.5 } },
    ]);
  });

  it("new --set with a number that is not a number creates nothing", async () => {
    const { code, err, writes } = await cli(["new", "Two", "--set", "Estimate=lots"]);
    expect(code).toBe(1);
    expect(err).toContain('Estimate takes a number, and "lots" is not one.');
    expect(writes).toEqual([]);
  });

  it("set with --remove fails and leaves the links as they were", async () => {
    const { code, err, seen } = await cli([
      "set",
      "T-1",
      "Pull requests",
      "--remove",
      "https://x/pull/1",
    ]);
    expect(code).toBe(1);
    expect(err).toContain("set replaces a value, and cannot remove one. Nothing was written.");
    expect(seen).toEqual([]);
  });

  it("a command given a flag it does not read fails and names the flag", async () => {
    for (const args of [
      ["new", "Two", "--description", "words"],
      ["new", "Two", "--file", "notes.md"],
      ["new", "Two", "--parent", "T-1"],
    ]) {
      const { code, err, seen } = await cli(args);
      expect(code, args.join(" ")).toBe(1);
      expect(err).toContain(`new does not read ${args[2]}. Nothing was written.`);
      expect(seen).toEqual([]);
      server?.close();
    }
  });

  it("names every stray flag at once, and says what the command reads", async () => {
    const { code, err } = await cli(["set", "T-1", "Estimate", "2", "--force", "--to", "x"]);
    expect(code).toBe(1);
    expect(err).toContain("set does not read --force, --to. Nothing was written. It reads --add.");
  });

  it("a former member prints by name in list", async () => {
    const { code, out } = await cli(["list"]);
    expect(code).toBe(0);
    expect(out).toContain("Dee (left)");
    expect(out).not.toContain("?");
  });

  it("a former member prints by name in task", async () => {
    const { code, out } = await cli(["task", "T-1"]);
    expect(code).toBe(0);
    expect(out).toContain("Assignee: Dee (left)");
  });

  it("a value still offers only members", async () => {
    const { code, err, writes } = await cli(["set", "T-1", "Assignee", "Dee"]);
    expect(code).toBe(1);
    expect(err).toContain('No member called "Dee". Members: Ada');
    expect(writes).toEqual([]);
  });
});
