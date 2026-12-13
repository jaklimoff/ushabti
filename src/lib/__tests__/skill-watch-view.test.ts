import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

/** `board.mjs watch --view` keeps what waits in its state file, and on the
    next start lets it go or starts it from the view's queue alone. */
const BOARD_MJS = path.resolve(process.cwd(), "examples/skill/ushabti/board.mjs");

const AGENT = "u-agent";
const VIEW = { id: "v-queue", name: "Agent queue" };

/* Each start owns its board and its watcher, and only `afterEach` sweeps
   them all. A test that ran out of time goes on in the background, and once
   it reached the next test's board through a shared variable: it closed it,
   and that test failed too. */
type Live = { server: Server; child?: ReturnType<typeof spawn> };
const live = new Set<Live>();
/* The watcher starts a command in a group of its own, and only the watcher
   stops that group. A SIGKILL to the watcher leaves the command running, so
   the sweep stops each pid a stubborn command wrote, and its group. */
const trapped = new Set<string>();
const made = new Set<string>();
/** A temp folder that `afterEach` removes. */
function tempDir(prefix: string) {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  made.add(dir);
  return dir;
}
const kill = (pid: number) => {
  try {
    process.kill(pid, "SIGKILL");
  } catch {
    // Already gone.
  }
};
afterEach(() => {
  for (const one of live) {
    one.child?.kill("SIGKILL");
    one.server.close();
  }
  live.clear();
  for (const file of trapped) {
    let pids: number[] = [];
    try {
      pids = readFileSync(file, "utf8").split("\n").filter(Boolean).map(Number);
    } catch {
      // No pid was written.
    }
    for (const pid of pids) {
      kill(-pid);
      kill(pid);
    }
  }
  trapped.clear();
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
  made.clear();
});

/** Stops one watcher and its board, as a machine going down would. */
async function halt(one: Live, signal: NodeJS.Signals = "SIGKILL") {
  const c = one.child!;
  const gone = new Promise((done) => c.once("exit", done));
  c.kill(signal);
  await gone;
  await new Promise((done) => one.server.close(done));
  live.delete(one);
}

type World = {
  /** Who the task's assignee is, or no task at all: archived or deleted. */
  assignee?: string;
  /** What the view shows. */
  queue: string[];
  /** The view the saved holds were kept for. */
  heldFor?: string;
};

async function restart(world: World) {
  const state = path.join(tempDir("ushabti-view-"), "watch.json");
  writeFileSync(
    state,
    JSON.stringify({
      projectId: "p1",
      cursor: "2026-11-09T10:00:00.000Z",
      seen: [],
      viewId: world.heldFor ?? VIEW.id,
      held: [{ taskId: "t1", key: "T-1", event: "assigned", told: true }],
    }),
  );
  const posts: string[] = [];
  let passes = 0;
  let passed: () => void = () => {};
  const done = new Promise<void>((resolve) => (passed = resolve));
  const server = createServer((req, res) => {
    req.resume();
    req.on("end", () => {
      const url = req.url ?? "";
      if (url.endsWith("/stream")) {
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        res.write("event: ready\ndata: {}\n\n");
        return;
      }
      let body: unknown = {};
      if (url === "/api/agent/me") {
        body = {
          agent: { id: AGENT, name: "Reis" },
          project: { id: "p1", name: "Demo", key: "T" },
        };
      } else if (url === "/api/projects/p1/board") {
        body = {
          views: [{ id: "v-board", name: "Board" }, VIEW],
          properties: [{ id: "p-who", name: "Assignee", type: "person", options: [] }],
          tasks: world.assignee
            ? [{ id: "t1", key: "T-1", title: "One", values: { "p-who": world.assignee } }]
            : [],
        };
      } else if (url === `/api/views/${VIEW.id}/tasks`) {
        body = { view: VIEW, tasks: world.queue.map((id) => ({ id, key: "T-1" })) };
      } else if (url.startsWith("/api/projects/p1/activity?")) {
        body = { entries: [] };
        // The pass ends after this page: give it a moment to write the state.
        if (++passes === 1) setTimeout(passed, 300);
      } else {
        // A comment or the claim: counted, then refused, so no harness starts.
        posts.push(`${req.method} ${url}`);
        res.writeHead(409, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Held." }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(body));
    });
  });
  const one: Live = { server };
  live.add(one);
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  const { port } = server.address() as AddressInfo;
  const child = (one.child = spawn(
    process.execPath,
    [BOARD_MJS, "watch", "--run", "exit 0", "--view", "agent queue", "--state", state],
    { env: { ...process.env, USHABTI_URL: `http://127.0.0.1:${port}`, USHABTI_TOKEN: "ush_test" } },
  ));
  let out = "";
  child.stdout!.on("data", (chunk) => (out += chunk));
  child.stderr!.on("data", (chunk) => (out += chunk));
  await done;
  const saved = JSON.parse(readFileSync(state, "utf8"));
  return { out, posts, held: saved.held as { taskId: string }[] };
}

describe("board.mjs watch --view", () => {
  it("starts a task held before a restart once the view shows it", async () => {
    const { out, posts, held } = await restart({ assignee: AGENT, queue: ["t1"] });
    expect(out).toContain("1 held");
    expect(posts).toEqual(["POST /api/tasks/t1/run"]);
    // The claim was refused, so the hold still remembers who was told.
    expect(held.map((h) => h.taskId)).toEqual(["t1"]);
  });

  it("keeps a held task across a restart, and does not say it waits again", async () => {
    const { out, posts, held } = await restart({ assignee: AGENT, queue: [] });
    expect(out).not.toContain("T-1: assigned");
    expect(posts).toEqual([]);
    expect(held.map((h) => h.taskId)).toEqual(["t1"]);
  });

  it("lets a held task go when it is no longer assigned to the agent", async () => {
    const { out, posts, held } = await restart({ assignee: "u-ada", queue: ["t1"] });
    expect(out).toContain("T-1: no longer mine");
    expect(posts).toEqual([]);
    expect(held).toEqual([]);
  });

  it("lets a held task go when it is archived or deleted", async () => {
    const { out, posts, held } = await restart({ queue: [] });
    expect(out).toContain("T-1: archived or deleted");
    expect(posts).toEqual([]);
    expect(held).toEqual([]);
  });

  it("drops holds kept for another view, and still takes what this one shows", async () => {
    const { out, posts, held } = await restart({
      assignee: AGENT,
      queue: ["t1"],
      heldFor: "v-other",
    });
    expect(out).toContain("0 held");
    expect(posts).toEqual(["POST /api/tasks/t1/run"]);
    expect(held).toEqual([]);
  });
});

/* --- the take reads the view -------------------------------------------- */

type Run = { id: string; agentId: string; status: string; control?: string };
type Task = {
  id: string;
  key: string;
  assignee?: string;
  run?: Run | null;
  updatedAt?: string;
};
type Line = { kind: string; data: Record<string, unknown>; actorId?: string; actorKind?: string };

type Board = {
  tasks: Task[];
  /** The ids the view shows, in its order. */
  view: string[];
  /** Rows as a board before USH-552 answers them: an id and a key. */
  oldRows?: boolean;
  /** The status a claim answers, when it is refused. */
  refuse?: (taskId: string) => number | undefined;
};

/** A board that keeps runs, comments and a feed, and rings on demand. */
async function fake(world: Board, args: string[] = [], env: Record<string, string> = {}) {
  const claims: string[] = [];
  const comments: { taskId: string; body: string }[] = [];
  const lines: Line[] = [];
  const ends = new Map<string, string>();
  let boardReads = 0;
  let queueReads = 0;
  /* The archived stamp each board read sent, or null for none. */
  const stamps: (string | null)[] = [];
  let stream: import("node:http").ServerResponse | null = null;
  let feed = 0;
  const task = (id: string) => world.tasks.find((t) => t.id === id);

  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const url = req.url ?? "";
      const json = (status: number, body: unknown) => {
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(body));
      };
      if (url.endsWith("/stream")) {
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        res.write("event: ready\ndata: {}\n\n");
        stream = res;
        return;
      }
      if (url === "/api/agent/me")
        return json(200, {
          agent: { id: AGENT, name: "Reis" },
          project: { id: "p1", name: "Demo", key: "T" },
        });
      const [where, query = ""] = url.split("?");
      if (where === "/api/projects/p1/board") {
        boardReads++;
        stamps.push(new URLSearchParams(query).get("archivedStamp"));
        return json(200, {
          archivedStamp: `stamp-${boardReads}`,
          views: [{ id: "v-board", name: "Board" }, VIEW],
          properties: [{ id: "p-who", name: "Assignee", type: "person", options: [] }],
          tasks: world.tasks.map((t) => ({
            id: t.id,
            key: t.key,
            title: t.key,
            values: t.assignee ? { "p-who": t.assignee } : {},
          })),
          runs: world.tasks
            .filter((t) => t.run)
            .map((t) => ({
              id: t.run!.id,
              taskId: t.id,
              agent: { id: t.run!.agentId },
              status: t.run!.status,
            })),
        });
      }
      if (url === `/api/views/${VIEW.id}/tasks`) {
        queueReads++;
        const rows = world.view.map((id) => {
          const t = task(id)!;
          return world.oldRows
            ? { id, key: t.key }
            : {
                id,
                key: t.key,
                assigneeIds: t.assignee ? [t.assignee] : [],
                run: t.run ?? null,
                updatedAt: t.updatedAt ?? "2026-12-05T10:00:00.000Z",
              };
        });
        return json(200, { view: VIEW, tasks: rows });
      }
      if (url === "/api/projects/p1/activity")
        return json(200, { entries: [], now: "2026-12-05T10:00:00.000Z" });
      if (url.startsWith("/api/projects/p1/activity?")) {
        const fresh = lines.splice(0).map((l) => ({
          id: `a${feed++}`,
          kind: l.kind,
          taskId: "t1",
          taskKey: "T-1",
          data: l.data,
          createdAt: "2026-12-05T10:00:01.000Z",
          actor: { id: l.actorId ?? "u-ada", name: "Ada", kind: l.actorKind ?? "human" },
        }));
        return json(200, { entries: fresh });
      }
      const claim = /^\/api\/tasks\/([^/]+)\/run$/.exec(url);
      if (claim && req.method === "POST") {
        const id = claim[1];
        claims.push(id);
        const status = world.refuse?.(id);
        if (status) return json(status, { error: "Refused." });
        const run = { id: `r${claims.length}`, agentId: AGENT, status: "running" };
        task(id)!.run = run;
        return json(201, { run: { id: run.id }, rules: null });
      }
      const comment = /^\/api\/tasks\/([^/]+)\/comments$/.exec(url);
      if (comment) {
        comments.push({ taskId: comment[1], body: JSON.parse(raw).body });
        // A comment touches the task, as on the board.
        const t = task(comment[1])!;
        const was = Date.parse(t.updatedAt ?? "2026-12-05T10:00:00.000Z");
        t.updatedAt = new Date(was + 60_000).toISOString();
        return json(201, {});
      }
      const run = /^\/api\/runs\/([^/?]+)/.exec(url);
      if (run) {
        const id = run[1];
        const open = world.tasks.find((t) => t.run?.id === id)?.run;
        if (req.method === "PATCH") {
          const said = JSON.parse(raw);
          if (said.status && open) {
            ends.set(id, said.status);
            world.tasks.find((t) => t.run?.id === id)!.run = null;
          }
          return json(200, {});
        }
        return json(200, {
          run: open
            ? { id, status: open.status, endedAt: null, control: open.control ?? null }
            : { id, status: ends.get(id) ?? "done", endedAt: "2026-12-05T10:01:00.000Z" },
        });
      }
      json(404, { error: "Not here." });
    });
  });
  const one: Live = { server };
  live.add(one);
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  const { port } = server.address() as AddressInfo;
  const child = (one.child = spawn(
    process.execPath,
    [
      BOARD_MJS,
      "watch",
      "--view",
      "Agent queue",
      ...(args.includes("--run") ? [] : ["--run", "exit 0"]),
      ...args,
    ],
    {
      env: {
        ...process.env,
        USHABTI_URL: `http://127.0.0.1:${port}`,
        USHABTI_TOKEN: "ush_test",
        ...env,
      },
    },
  ));
  const seen = { out: "" };
  child.stdout!.on("data", (chunk) => (seen.out += chunk));
  child.stderr!.on("data", (chunk) => (seen.out += chunk));
  const ring = () => stream?.write("event: change\ndata: {}\n\n");
  return {
    claims,
    comments,
    lines,
    seen,
    ring,
    ends,
    reads: () => ({ board: boardReads, queue: queueReads }),
    stamps,
    halt: (signal?: NodeJS.Signals) => halt(one, signal),
  };
}

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
async function until(test: () => boolean, ms = 4_000) {
  const end = Date.now() + ms;
  while (!test()) {
    if (Date.now() > end) throw new Error("timed out");
    await pause(25);
  }
}

describe("board.mjs watch --view takes what the view shows", () => {
  it("takes a task the view shows and that names it, at start, with no state and no feed", async () => {
    const world: Board = { tasks: [{ id: "t1", key: "T-1", assignee: AGENT }], view: ["t1"] };
    const b = await fake(world);
    await until(() => b.claims.length === 1);
    expect(b.claims).toEqual(["t1"]);
    await until(() => b.seen.out.includes("T-1: assigned"));
    expect(b.comments.filter((c) => c.body.startsWith("I wait"))).toEqual([]);
    // The start reads the board once, to find the view. A pass reads the
    // queue and never the board.
    const { board, queue } = b.reads();
    b.ring();
    await until(() => b.reads().queue > queue);
    expect(b.reads().board).toBe(board);
  });

  it("takes a task that entered the view after a line of a property that is not a person", async () => {
    const world: Board = { tasks: [{ id: "t1", key: "T-1", assignee: AGENT }], view: [] };
    const b = await fake(world);
    await until(() => b.reads().queue >= 1);
    await pause(200);
    expect(b.claims).toEqual([]);
    world.view = ["t1"];
    b.lines.push({ kind: "value", data: { propertyId: "p-ok", type: "checkbox", value: true } });
    b.ring();
    await until(() => b.claims.length === 1);
    expect(b.claims).toEqual(["t1"]);
  });

  it("takes a task the agent created and assigned itself once the view shows it, and says nothing", async () => {
    const world: Board = { tasks: [{ id: "t1", key: "T-1", assignee: AGENT }], view: [] };
    const b = await fake(world);
    await until(() => b.reads().queue >= 1);
    b.lines.push({
      kind: "created",
      data: { title: "One", assigneeIds: [AGENT] },
      actorId: AGENT,
      actorKind: "agent",
    });
    b.ring();
    await pause(600);
    expect(b.claims).toEqual([]);
    world.view = ["t1"];
    b.ring();
    await until(() => b.claims.length === 1);
    await pause(300);
    expect(b.comments.filter((c) => c.body.startsWith("I wait"))).toEqual([]);
  });

  it("leaves a task in the view that names somebody else", async () => {
    const world: Board = { tasks: [{ id: "t1", key: "T-1", assignee: "u-ada" }], view: ["t1"] };
    const b = await fake(world);
    await until(() => b.reads().queue >= 1);
    b.ring();
    await pause(600);
    expect(b.claims).toEqual([]);
  });

  it("takes only a free task: another agent's hand-over, not its own", async () => {
    const run = (n: string, agentId: string, status: string) => ({ id: n, agentId, status });
    const world: Board = {
      tasks: [
        { id: "t1", key: "T-1", assignee: AGENT, run: run("x1", "u-bot", "running") },
        { id: "t2", key: "T-2", assignee: AGENT, run: run("x2", AGENT, "waiting") },
        { id: "t3", key: "T-3", assignee: AGENT, run: run("x3", "u-bot", "paused") },
        { id: "t4", key: "T-4", assignee: AGENT, run: run("x4", AGENT, "handed_over") },
        { id: "t5", key: "T-5", assignee: AGENT, run: run("x5", "u-bot", "handed_over") },
      ],
      view: ["t1", "t2", "t3", "t4", "t5"],
    };
    const b = await fake(world, ["--jobs", "5", "--run", "sleep 1"]);
    await until(() => b.claims.length === 1);
    await pause(400);
    expect(b.claims).toEqual(["t5"]);
  });

  it("does not take a task left in the view again, says so once, and takes it after it came back", async () => {
    const world: Board = { tasks: [{ id: "t1", key: "T-1", assignee: AGENT }], view: ["t1"] };
    const b = await fake(world);
    await until(() => b.comments.length === 1);
    expect(b.comments[0].body).toBe(
      'My run ended and this task is still in the view "Agent queue". ' +
        "I start it again once it has left the view and come back.",
    );
    for (let i = 0; i < 3; i++) {
      b.ring();
      await pause(350);
    }
    expect(b.claims).toEqual(["t1"]);
    expect(b.comments.length).toBe(1);

    world.view = [];
    b.ring();
    await until(() => b.seen.out.includes("T-1: left the view"));
    world.view = ["t1"];
    b.ring();
    await until(() => b.claims.length === 2);
  });

  it("takes one at a time in the view's order, and never one that left meanwhile", async () => {
    const world: Board = {
      tasks: [
        { id: "t1", key: "T-1", assignee: AGENT },
        { id: "t2", key: "T-2", assignee: AGENT },
        { id: "t3", key: "T-3", assignee: AGENT },
      ],
      view: ["t3", "t1", "t2"],
    };
    const b = await fake(world, ["--jobs", "1", "--run", "sleep 1"]);
    await until(() => b.claims.length === 1);
    expect(b.claims).toEqual(["t3"]);
    // It leaves the view while T-3 runs; the next claim reads the view again.
    world.view = ["t3", "t2"];
    b.ring();
    await pause(400);
    expect(b.claims).toEqual(["t3"]);
    await until(() => b.claims.length === 2);
    expect(b.claims).toEqual(["t3", "t2"]);
    await pause(1_500);
    expect(b.claims).toEqual(["t3", "t2"]);
  });

  it("does not repeat a claim answered 409 on every ring", async () => {
    const world: Board = {
      tasks: [{ id: "t1", key: "T-1", assignee: AGENT }],
      view: ["t1"],
      refuse: () => 409,
    };
    const b = await fake(world);
    await until(() => b.claims.length === 1);
    for (let i = 0; i < 3; i++) {
      b.ring();
      await pause(350);
    }
    expect(b.claims).toEqual(["t1"]);
    expect(b.comments).toEqual([]);
  });

  it("looks at the view again after a quiet while, for a rule that flips with the clock", async () => {
    const world: Board = { tasks: [{ id: "t1", key: "T-1", assignee: AGENT }], view: [] };
    const b = await fake(world, [], { USHABTI_WATCH_PASS_MS: "300" });
    await until(() => b.reads().queue >= 1);
    world.view = ["t1"];
    await until(() => b.claims.length === 1);
  });

  it("reads the board for rows that do not name anybody", async () => {
    const world: Board = {
      tasks: [
        { id: "t1", key: "T-1", assignee: "u-ada" },
        {
          id: "t2",
          key: "T-2",
          assignee: AGENT,
          run: { id: "x", agentId: "u-bot", status: "running" },
        },
        { id: "t3", key: "T-3", assignee: AGENT },
      ],
      view: ["t1", "t2", "t3"],
      oldRows: true,
    };
    const b = await fake(world);
    await until(() => b.claims.length === 1);
    expect(b.claims).toEqual(["t3"]);
    expect(b.reads().board).toBeGreaterThanOrEqual(1);
  });

  it("sends back on its next board read the archived stamp its last one carried", async () => {
    const world: Board = {
      tasks: [{ id: "t1", key: "T-1", assignee: "u-ada" }],
      view: ["t1"],
      oldRows: true,
    };
    const b = await fake(world);
    await until(() => b.reads().board >= 1);
    b.ring();
    await until(() => b.reads().board >= 2);
    b.ring();
    await until(() => b.reads().board >= 3);
    expect(b.stamps.slice(0, 3)).toEqual([null, "stamp-1", "stamp-2"]);
  });
});

/* --- across a restart ------------------------------------------------- */

/* A start of board.mjs is a new Node process that compiles a script of three
   thousand lines, then waits 250 ms after the stream's ready for its first
   pass. That is about 0.4 s on an idle machine and seconds on a busy CI
   runner. The tests below start the watcher twice and stop it once between,
   which did not fit vitest's 5 s. So each wait for a start gets START_MS, and
   each test two of them and room for the rest. */
const START_MS = 8_000;
const TWO_STARTS = 2 * START_MS + 4_000;

const stateFile = () => path.join(tempDir("ushabti-aside-"), "watch.json");
type Aside = { taskId: string; key: string; noted: boolean; updatedAt: string | null };
const asideIn = (file: string): Aside[] => {
  try {
    return JSON.parse(readFileSync(file, "utf8")).aside ?? [];
  } catch {
    return [];
  }
};

describe(
  "board.mjs watch --view --state remembers what it worked on",
  { timeout: TWO_STARTS },
  () => {
    /** A first watcher takes T-1, its run ends, it says once that the task
      stays, and a later pass stamps the task as it is after that comment. */
    async function workedOnce(state: string) {
      const world: Board = { tasks: [{ id: "t1", key: "T-1", assignee: AGENT }], view: ["t1"] };
      const b = await fake(world, ["--state", state]);
      await until(() => b.comments.length === 1, START_MS);
      b.ring();
      await until(() => asideIn(state)[0]?.updatedAt === "2026-12-05T10:01:00.000Z");
      expect(asideIn(state)).toMatchObject([{ taskId: "t1", key: "T-1", noted: true }]);
      await b.halt();
      return world;
    }

    it("does not run a task again after a restart when nobody changed it, and says nothing twice", async () => {
      const state = stateFile();
      const world = await workedOnce(state);
      const b = await fake(world, ["--state", state]);
      await until(() => b.reads().queue >= 1, START_MS);
      for (let i = 0; i < 3; i++) {
        b.ring();
        await pause(350);
      }
      expect(b.claims).toEqual([]);
      expect(b.comments).toEqual([]);
    });

    it("runs a task again once after a restart when somebody changed it while the watcher was down", async () => {
      const state = stateFile();
      const world = await workedOnce(state);
      world.tasks[0].updatedAt = "2026-12-05T12:00:00.000Z";
      const b = await fake(world, ["--state", state]);
      await until(() => b.claims.length === 1, START_MS);
      expect(b.seen.out).toContain("T-1: changed while I was away");
      for (let i = 0; i < 3; i++) {
        b.ring();
        await pause(350);
      }
      expect(b.claims).toEqual(["t1"]);
    });

    it("keeps a task claimed a moment before a kill, and stamps it on the first pass", async () => {
      const state = stateFile();
      const world: Board = { tasks: [{ id: "t1", key: "T-1", assignee: AGENT }], view: ["t1"] };
      const a = await fake(world, ["--state", state, "--run", "sleep 30"]);
      await until(() => asideIn(state).length === 1, START_MS);
      expect(asideIn(state)[0].updatedAt).toBeNull();
      await a.halt();
      // The killed watcher's run is still open; then the lease closes it.
      world.tasks[0].run = null;
      world.tasks[0].updatedAt = "2026-12-05T12:00:00.000Z";
      const b = await fake(world, ["--state", state]);
      // Its run ended meanwhile, so it says once that the task stays, and the
      // next pass stamps the task as that comment left it.
      await until(() => b.comments.length === 1, START_MS);
      b.ring();
      await until(() => asideIn(state)[0]?.updatedAt === "2026-12-05T12:01:00.000Z");
      b.ring();
      await pause(400);
      expect(b.claims).toEqual([]);
    });

    it("frees on a SIGTERM what it was running, so the next start takes it again", async () => {
      const state = stateFile();
      const world: Board = { tasks: [{ id: "t1", key: "T-1", assignee: AGENT }], view: ["t1"] };
      const a = await fake(world, ["--state", state, "--run", "sleep 30"]);
      await until(() => asideIn(state).length === 1, START_MS);
      await a.halt("SIGTERM");
      expect(a.ends.get("r1")).toBe("lost");
      expect(asideIn(state)).toEqual([]);
      const b = await fake(world, ["--state", state]);
      await until(() => b.claims.length === 1, START_MS);
      expect(b.claims).toEqual(["t1"]);
    });

    it("loads a state file of the shape before the set was kept, and takes what the view shows", async () => {
      const state = stateFile();
      writeFileSync(
        state,
        JSON.stringify({
          projectId: "p1",
          cursor: "2026-12-05T09:00:00.000Z",
          seen: [],
          viewId: VIEW.id,
          held: [],
        }),
      );
      const world: Board = { tasks: [{ id: "t1", key: "T-1", assignee: AGENT }], view: ["t1"] };
      const b = await fake(world, ["--state", state]);
      await until(() => b.claims.length === 1, START_MS);
      expect(b.claims).toEqual(["t1"]);
      await until(() => asideIn(state).length === 1);
    });

    it("keeps nothing without --state: a start takes again a task whose last run failed", async () => {
      const world: Board = { tasks: [{ id: "t1", key: "T-1", assignee: AGENT }], view: ["t1"] };
      const a = await fake(world, ["--run", "exit 1"]);
      await until(() => world.tasks[0].run === null, START_MS);
      await a.halt();
      const b = await fake(world);
      await until(() => b.claims.length === 1, START_MS);
    });
  },
);

/* --- a command that ignores SIGTERM ------------------------------------- */

describe("board.mjs watch stops a command that ignores SIGTERM", () => {
  const pidsIn = (file: string) =>
    readFileSync(file, "utf8").split("\n").filter(Boolean).map(Number);
  const alive = (pid: number) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };
  /** A shell that ignores TERM and writes its pid, so the test can look for
      it. It ends by itself within 29 s, longer than each test's 20 s, so a
      shell nothing could stop, as when vitest itself dies, still goes. */
  function stubborn() {
    const pids = path.join(tempDir("ushabti-trap-"), "pids");
    writeFileSync(pids, "");
    trapped.add(pids);
    return {
      pids,
      run:
        `trap '' TERM; echo $$ >> ${pids}; end=$(( $(date +%s) + 29 )); ` +
        `while [ "$(date +%s)" -lt "$end" ]; do sleep 0.1; done`,
    };
  }
  const fast = { USHABTI_WATCH_LOOK_MS: "200", USHABTI_WATCH_GRACE_MS: "1000" };

  it("kills it after the grace, closes the run as a stop, and the slot takes the next task", async () => {
    const { pids, run } = stubborn();
    const world: Board = {
      tasks: [
        { id: "t1", key: "T-1", assignee: AGENT },
        { id: "t2", key: "T-2", assignee: AGENT },
      ],
      view: ["t1", "t2"],
    };
    const b = await fake(world, ["--jobs", "1", "--run", run], fast);
    await until(() => pidsIn(pids).length === 1);
    expect(b.claims).toEqual(["t1"]);
    const [pid] = pidsIn(pids);
    const asked = Date.now();
    world.tasks[0].run!.control = "stop";
    await until(() => b.ends.get("r1") === "stopped", 5_000);
    expect(Date.now() - asked).toBeGreaterThanOrEqual(1_000);
    expect(b.seen.out).toContain("did not end 1s after SIGTERM, so it gets SIGKILL");
    expect(alive(pid)).toBe(false);
    // The one slot is free again, so the next task in the view starts.
    await until(() => b.claims.length === 2, 5_000);
    expect(b.claims).toEqual(["t1", "t2"]);
  }, 20_000);

  it("waits for it on leaving, and leaves nothing behind", async () => {
    const { pids, run } = stubborn();
    const world: Board = { tasks: [{ id: "t1", key: "T-1", assignee: AGENT }], view: ["t1"] };
    const b = await fake(world, ["--run", run], fast);
    await until(() => pidsIn(pids).length === 1);
    const [pid] = pidsIn(pids);
    const asked = Date.now();
    await b.halt("SIGTERM");
    expect(Date.now() - asked).toBeGreaterThanOrEqual(1_000);
    expect(b.ends.get("r1")).toBe("lost");
    expect(alive(pid)).toBe(false);
  }, 20_000);
});
