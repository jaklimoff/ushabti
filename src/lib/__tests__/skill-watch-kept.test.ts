import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

/**
 * `board.mjs watch` keeps what a person says while a session works, and
 * takes it up once the run ends. With `--state` the file keeps the work in
 * hand across a stop, a SIGTERM or a SIGKILL, and the next start takes it
 * up again. Each test runs the real script against a fake board.
 */
const BOARD_MJS = path.resolve(process.cwd(), "examples/skill/ushabti/board.mjs");
const AGENT = { id: "u-agent", name: "Reis" };
const PERSON = { id: "u-ada", name: "Ada", kind: "human" as const };
const VIEW = { id: "v-queue", name: "Agent queue" };
const DONE = "o-done";

type Comment = {
  id: string;
  body: string;
  createdAt: string;
  author: { id: string; name: string; kind: string };
};
type Run = {
  id: string;
  taskId: string;
  agentId: string;
  status: string;
  control: string | null;
  startedAt: string;
  updatedAt: string;
  endedAt: string | null;
};
type Task = {
  id: string;
  key: string;
  assignee?: string;
  status?: string;
  comments: Comment[];
};
type Entry = {
  id: string;
  kind: string;
  taskId: string;
  taskKey: string;
  data: Record<string, unknown>;
  createdAt: string;
  actor: { id: string; name: string; kind: string };
};
type World = {
  tasks: Task[];
  runs: Run[];
  feed: Entry[];
  /** The ids the view shows, in its order. */
  view: string[];
  /** How long each session works, in ms. */
  sleep: number;
  sessions: { taskId: string; event: string; run: string }[];
  claims: string[];
  /** Each PATCH of a run, as `<run id> <what it said>`. */
  patches: string[];
  /** A report the first session sends once `gate` opens. */
  report?: Record<string, unknown>;
  gate?: boolean;
};

const made = new Set<string>();
const live = new Set<{ server: Server; child?: ReturnType<typeof spawn> }>();
afterEach(() => {
  for (const one of live) {
    one.child?.kill("SIGKILL");
    one.server.close();
  }
  live.clear();
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
  made.clear();
});

const tempDir = () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "ushabti-kept-"));
  made.add(dir);
  return dir;
};

/** The harness: says which session it is, then works as long as the board says. */
function sessionScript() {
  const file = path.join(tempDir(), "session.mjs");
  writeFileSync(
    file,
    `const url = process.env.USHABTI_URL;
const q = "task=" + process.argv[2] + "&event=" + process.argv[3] + "&run=" + process.env.USHABTI_RUN;
const plan = await (await fetch(url + "/test/session?" + q, { method: "POST" })).json();
if (plan.report) {
  // Waits for the test to open the gate, then reports as the session's own step would.
  while (!(await (await fetch(url + "/test/gate")).json()).open)
    await new Promise((done) => setTimeout(done, 50));
  await fetch(url + "/api/runs/" + process.env.USHABTI_RUN, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(plan.report),
  });
}
await new Promise((done) => setTimeout(done, plan.sleep));
`,
  );
  return file;
}

const now = () => new Date().toISOString();
let lines = 0;

function world(tasks: Partial<Task>[], over: Partial<World> = {}): World {
  return {
    tasks: tasks.map((t, i) => ({ id: `t${i + 1}`, key: `T-${i + 1}`, comments: [], ...t })),
    runs: [],
    feed: [],
    view: [],
    sleep: 200,
    sessions: [],
    claims: [],
    patches: [],
    ...over,
  };
}

/** A person writes a comment that names the agent. */
function mention(w: World, taskId: string, body = "@Reis have a look") {
  const task = w.tasks.find((t) => t.id === taskId)!;
  const id = `c${++lines}`;
  const at = now();
  task.comments.push({ id, body, createdAt: at, author: PERSON });
  w.feed.push({
    id: `a${lines}`,
    kind: "comment",
    taskId,
    taskKey: task.key,
    data: { commentId: id, action: "created" },
    createdAt: at,
    actor: PERSON,
  });
}

/** A person gives the task to the agent. */
function assign(w: World, taskId: string) {
  const task = w.tasks.find((t) => t.id === taskId)!;
  task.assignee = AGENT.id;
  w.feed.push({
    id: `a${++lines}`,
    kind: "value",
    taskId,
    taskKey: task.key,
    data: { propertyId: "p-who", type: "person", personId: AGENT.id },
    createdAt: now(),
    actor: PERSON,
  });
}

const openRun = (w: World, taskId: string) =>
  w.runs.find((r) => r.taskId === taskId && !r.endedAt) ?? null;

/** Ends a run as the board would: a person's Take over, or the lease. */
function endRun(w: World, runId: string, status: string) {
  const run = w.runs.find((r) => r.id === runId)!;
  run.status = status;
  run.endedAt = now();
  run.updatedAt = run.endedAt;
}

async function fakeBoard(w: World) {
  const streams = new Set<ServerResponse>();
  const ring = () => {
    for (const s of streams) s.write("event: change\ndata: {}\n\n");
  };
  const json = (res: ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(body));
  };
  const viewRun = (r: Run | null) => r && { id: r.id, agentId: r.agentId, status: r.status };
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      const url = req.url ?? "";
      const method = req.method ?? "GET";
      const [where, query = ""] = url.split("?");
      if (where.endsWith("/stream")) {
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        res.write("event: ready\ndata: {}\n\n");
        streams.add(res);
        // The answer's close, not the request's: that one comes once its body is read.
        res.on("close", () => streams.delete(res));
        return;
      }
      if (where === "/api/agent/me")
        return json(res, 200, { agent: AGENT, project: { id: "p1", name: "Demo", key: "T" } });
      if (url === "/api/projects/p1/activity")
        return json(res, 200, { entries: [], now: new Date(Date.now() - 60_000).toISOString() });
      if (where === "/api/projects/p1/activity") {
        const after = new URLSearchParams(query).get("after") ?? "";
        return json(res, 200, { entries: w.feed.filter((e) => e.createdAt > after) });
      }
      if (where === "/api/projects/p1/board") {
        return json(res, 200, {
          project: { id: "p1", doneWhen: { propertyId: "p-status", optionIds: [DONE] } },
          views: [{ id: "v-board", name: "Board" }, VIEW],
          properties: [
            { id: "p-who", name: "Assignee", type: "person", options: [] },
            { id: "p-status", name: "Status", type: "select", options: [] },
          ],
          tasks: w.tasks.map((t) => ({
            id: t.id,
            key: t.key,
            title: t.key,
            values: {
              ...(t.assignee ? { "p-who": t.assignee } : {}),
              ...(t.status ? { "p-status": t.status } : {}),
            },
          })),
          runs: w.runs
            .filter((r) => !r.endedAt)
            .map((r) => ({ ...r, agent: { id: r.agentId, name: "?" } })),
        });
      }
      if (where === `/api/views/${VIEW.id}/tasks`) {
        const rows = w.view.map((id) => {
          const t = w.tasks.find((x) => x.id === id)!;
          return {
            id,
            key: t.key,
            assigneeIds: t.assignee ? [t.assignee] : [],
            run: viewRun(openRun(w, id)),
            updatedAt: "2026-12-25T10:00:00.000Z",
          };
        });
        return json(res, 200, { view: VIEW, tasks: rows });
      }
      const claim = /^\/api\/tasks\/([^/]+)\/run$/.exec(where);
      if (claim && method === "POST") {
        const id = claim[1];
        w.claims.push(id);
        if (openRun(w, id)) return json(res, 409, { error: "Another run is open." });
        const run: Run = {
          id: `r${w.claims.length}`,
          taskId: id,
          agentId: AGENT.id,
          status: "running",
          control: null,
          startedAt: now(),
          updatedAt: now(),
          endedAt: null,
        };
        w.runs.push(run);
        return json(res, 201, { run, rules: null });
      }
      const comments = /^\/api\/tasks\/([^/]+)\/comments$/.exec(where);
      if (comments && method === "POST") return json(res, 201, {});
      const task = /^\/api\/tasks\/([^/]+)$/.exec(where);
      if (task) {
        const t = w.tasks.find((x) => x.id === task[1]);
        if (!t) return json(res, 404, { error: "Task not found." });
        const open = openRun(w, t.id);
        return json(res, 200, {
          task: {
            id: t.id,
            key: t.key,
            title: t.key,
            description: "",
            archivedAt: null,
            values: t.assignee ? { "p-who": t.assignee } : {},
            comments: t.comments,
            run: open && { ...open, agent: { id: open.agentId, name: "?" } },
            pastRuns: w.runs
              .filter((r) => r.taskId === t.id && r.endedAt)
              .map((r) => ({ ...r, agent: { id: r.agentId, name: "?" } })),
          },
        });
      }
      const runPath = /^\/api\/runs\/([^/]+)$/.exec(where);
      if (runPath) {
        const run = w.runs.find((r) => r.id === runPath[1]);
        if (!run) return json(res, 404, { error: "No run." });
        if (method === "GET") return json(res, 200, { run });
        const patch = JSON.parse(raw || "{}");
        w.patches.push(`${run.id} ${patch.status ?? (patch.beat ? "beat" : "?")}`);
        if (run.endedAt) return json(res, 409, { error: "The run is over." });
        if (!patch.beat) run.updatedAt = now();
        if (patch.status) {
          run.status = patch.status;
          if (["done", "failed", "lost", "stopped"].includes(patch.status)) run.endedAt = now();
        }
        return json(res, 200, { run, control: null });
      }
      if (where === "/test/session") {
        const q = new URLSearchParams(query);
        w.sessions.push({
          taskId: q.get("task") ?? "",
          event: q.get("event") ?? "",
          run: q.get("run") ?? "",
        });
        const report = w.sessions.length === 1 ? w.report : undefined;
        return json(res, 200, { sleep: w.sleep, report });
      }
      if (where === "/test/gate") return json(res, 200, { open: Boolean(w.gate) });
      json(res, 404, { error: `No ${method} ${url}` });
    });
  });
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  const one: { server: Server; child?: ReturnType<typeof spawn> } = { server };
  live.add(one);
  return { one, ring, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}

function startWatch(
  board: Awaited<ReturnType<typeof fakeBoard>>,
  args: string[] = [],
  env: Record<string, string> = {},
) {
  const child = spawn(
    process.execPath,
    [BOARD_MJS, "watch", "--run", `node ${sessionScript()} {id} {event}`, ...args],
    {
      env: {
        ...process.env,
        USHABTI_URL: board.url,
        USHABTI_TOKEN: "ush_test",
        USHABTI_WATCH_LOOK_MS: "200",
        USHABTI_WATCH_RETRY_MS: "100",
        ...env,
      },
    },
  );
  board.one.child = child;
  const log = { out: "" };
  child.stdout!.on("data", (chunk) => (log.out += chunk));
  child.stderr!.on("data", (chunk) => (log.out += chunk));
  const exited = new Promise<number | null>((done) => child.on("exit", done));
  return { child, log, exited };
}

async function until(what: () => boolean, log: { out: string }, ms = 10_000) {
  const end = Date.now() + ms;
  while (!what()) {
    if (Date.now() > end) throw new Error(`timed out; the watcher said:\n${log.out}`);
    await new Promise((done) => setTimeout(done, 50));
  }
}
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

type Saved = {
  taskId: string;
  event: string | null;
  running: boolean;
  runId: string | null;
  kept: { what: string }[];
};
const workIn = (file: string): Saved[] => {
  try {
    return JSON.parse(readFileSync(file, "utf8")).work ?? [];
  } catch {
    return [];
  }
};

describe("board.mjs watch keeps what a person says during a run", () => {
  it("two mentions during one run start exactly one more session after it ends as done", async () => {
    const w = world([{}], { sleep: 1_500 });
    mention(w, "t1");
    const board = await fakeBoard(w);
    const { log } = startWatch(board, ["--on", "assigned,mention"]);
    await until(() => w.sessions.length === 1, log);
    mention(w, "t1", "@Reis and this too");
    mention(w, "t1", "@Reis one more thing");
    board.ring();
    await until(
      () => log.out.split("T-1: mention in the comment, kept until this run ends").length === 3,
      log,
    );
    await until(() => w.sessions.length === 2, log);
    expect(w.sessions[1]).toMatchObject({ taskId: "t1", event: "mention" });
    // The second session ends as done and starts nothing.
    await until(() => w.runs.length === 2 && w.runs.every((r) => r.status === "done"), log);
    await pause(1_000);
    expect(w.sessions).toHaveLength(2);
    expect(w.claims).toEqual(["t1", "t1"]);
  }, 30_000);

  it("a mention and an assignment during a mention's run are one session, and it is assigned", async () => {
    const w = world([{}, {}], { sleep: 1_200 });
    mention(w, "t1");
    const board = await fakeBoard(w);
    const { log } = startWatch(board, ["--on", "assigned,mention", "--jobs", "1"]);
    await until(() => w.sessions.length === 1, log);
    mention(w, "t1", "@Reis also this");
    assign(w, "t1");
    // T-2 waits for the slot as a mention, and its assignment makes it one assigned job.
    mention(w, "t2");
    assign(w, "t2");
    board.ring();
    await until(() => log.out.includes("T-1: assigned, kept until this run ends"), log);
    await until(
      () => log.out.includes("T-2: assigned, so the mention that waits is assigned now"),
      log,
    );
    await until(() => w.sessions.length === 3, log, 15_000);
    await pause(1_500);
    expect(w.sessions.map((s) => `${s.taskId} ${s.event}`)).toEqual([
      "t1 mention",
      "t2 assigned",
      "t1 assigned",
    ]);
  }, 30_000);

  it("a comment's mention that a step handed over wakes no second session", async () => {
    const w = world([{}], { sleep: 1_500, report: { step: "Going on" } });
    mention(w, "t1");
    const board = await fakeBoard(w);
    const { log } = startWatch(board, ["--on", "assigned,mention"]);
    await until(() => w.sessions.length === 1, log);
    await pause(20);
    mention(w, "t1", "@Reis use Postgres instead");
    board.ring();
    await until(
      () => log.out.includes("T-1: mention in the comment, kept until this run ends"),
      log,
    );
    await pause(20);
    w.gate = true;
    await until(
      () => log.out.includes("T-1: a report handed the comment over, so it wakes nobody"),
      log,
    );
    await until(() => w.runs[0]?.status === "done", log);
    await pause(1_200);
    expect(w.sessions).toHaveLength(1);
    expect(w.patches).toContain("r1 ?");
  }, 30_000);

  it("a comment's mention first handed over by the closing report wakes one session", async () => {
    const w = world([{}], { sleep: 600, report: { status: "done", log: "done" } });
    mention(w, "t1");
    const board = await fakeBoard(w);
    const { log } = startWatch(board, ["--on", "assigned,mention"]);
    await until(() => w.sessions.length === 1, log);
    await pause(20);
    mention(w, "t1", "@Reis one more thing");
    board.ring();
    await until(
      () => log.out.includes("T-1: mention in the comment, kept until this run ends"),
      log,
    );
    await pause(20);
    w.gate = true;
    await until(() => w.sessions.length === 2, log);
    expect(w.sessions[1]).toMatchObject({ taskId: "t1", event: "mention" });
    expect(log.out).not.toContain("a report handed the comment over");
    await until(() => w.runs.length === 2 && w.runs.every((r) => r.endedAt), log);
    await pause(800);
    expect(w.sessions).toHaveLength(2);
  }, 30_000);

  it("a mention from before a Stop starts nothing", async () => {
    const w = world([{}], { sleep: 5_000 });
    mention(w, "t1");
    const board = await fakeBoard(w);
    const { log } = startWatch(board, ["--on", "assigned,mention"]);
    await until(() => w.sessions.length === 1, log);
    mention(w, "t1", "@Reis wait, one more thing");
    board.ring();
    await until(() => log.out.includes("kept until this run ends"), log);
    w.runs[0].control = "stop";
    await until(() => w.runs[0].status === "stopped", log);
    await until(() => log.out.includes("T-1: stopped by a person, so what was written"), log);
    await pause(1_500);
    expect(w.sessions).toHaveLength(1);
    expect(w.claims).toEqual(["t1"]);
  }, 30_000);

  it("a mention from before a Take over starts nothing, and one after it wakes the agent", async () => {
    const w = world([{}], { sleep: 5_000 });
    mention(w, "t1");
    const board = await fakeBoard(w);
    const { log } = startWatch(board, ["--on", "assigned,mention"]);
    await until(() => w.sessions.length === 1, log);
    mention(w, "t1", "@Reis wait, one more thing");
    board.ring();
    await until(() => log.out.includes("kept until this run ends"), log);
    endRun(w, w.runs[0].id, "taken_over");
    await until(() => log.out.includes("T-1: taken over by a person"), log);
    await pause(1_000);
    expect(w.sessions).toHaveLength(1);

    w.sleep = 200;
    await pause(20);
    mention(w, "t1", "@Reis your turn again");
    board.ring();
    await until(() => w.sessions.length === 2, log);
    await pause(1_000);
    expect(w.sessions).toHaveLength(2);
  }, 30_000);
});

describe("board.mjs watch --state keeps the work in hand", () => {
  it("SIGTERM with one job running and one waiting: the next start takes both once", async () => {
    const state = path.join(tempDir(), "watch.json");
    const w = world([{}, {}], { sleep: 30_000 });
    assign(w, "t1");
    assign(w, "t2");
    const first = await fakeBoard(w);
    const one = startWatch(first, ["--on", "assigned,mention", "--jobs", "1", "--state", state]);
    await until(() => w.sessions.length === 1 && workIn(state).length === 2, one.log);
    expect(workIn(state)).toMatchObject([
      { taskId: "t1", event: "assigned", running: true, runId: "r1" },
      { taskId: "t2", event: "assigned", running: false },
    ]);
    one.child.kill("SIGTERM");
    expect(await one.exited).toBe(0);
    expect(w.runs[0].status).toBe("lost");
    expect(workIn(state).map((j) => j.taskId)).toEqual(["t1", "t2"]);

    w.sleep = 200;
    const second = await fakeBoard(w);
    const two = startWatch(second, ["--on", "assigned,mention", "--jobs", "1", "--state", state]);
    await until(() => w.sessions.length === 3, two.log);
    expect(two.log.out).toContain("T-1: my run from before was cut short, so I take it up again");
    await until(() => workIn(state).length === 0, two.log);
    await pause(1_000);
    expect(w.sessions.map((s) => `${s.taskId} ${s.event}`)).toEqual([
      "t1 assigned",
      "t1 assigned",
      "t2 assigned",
    ]);
    expect(w.claims).toEqual(["t1", "t1", "t2"]);
  }, 40_000);

  it("SIGKILL while its run stays open: the next start leaves the run alone, and takes the task once it is lost", async () => {
    const state = path.join(tempDir(), "watch.json");
    // The first session outlives its watcher, as a harness does after a kill -9.
    const w = world([{}], { sleep: 3_000 });
    assign(w, "t1");
    const first = await fakeBoard(w);
    const one = startWatch(first, ["--on", "assigned,mention", "--state", state]);
    await until(() => w.sessions.length === 1 && workIn(state)[0]?.running === true, one.log);
    one.child.kill("SIGKILL");
    await one.exited;
    expect(w.runs[0].endedAt).toBeNull();

    w.sleep = 200;
    const second = await fakeBoard(w);
    const two = startWatch(second, ["--on", "assigned,mention", "--state", state], {
      USHABTI_WATCH_PASS_MS: "300",
    });
    await until(() => two.log.out.includes("T-1: my run from before is still open"), two.log);
    await pause(1_200);
    expect(w.claims).toEqual(["t1"]);
    expect(w.sessions).toHaveLength(1);
    expect(workIn(state)).toMatchObject([{ taskId: "t1", running: true, runId: "r1" }]);
    // The second watcher never wrote on the run the file names.
    expect(w.patches.filter((p) => p.startsWith("r1 "))).toEqual([]);

    // The lease closes the silent run.
    endRun(w, "r1", "lost");
    await until(() => w.sessions.length === 2, two.log);
    await until(() => workIn(state).length === 0, two.log);
    await pause(1_000);
    expect(w.claims).toEqual(["t1", "t1"]);
    expect(w.sessions).toHaveLength(2);
  }, 40_000);

  it("ignores jobs kept for another agent", async () => {
    const state = path.join(tempDir(), "watch.json");
    writeFileSync(
      state,
      JSON.stringify({
        projectId: "p1",
        agentId: "u-other",
        cursor: now(),
        seen: [],
        work: [{ taskId: "t1", key: "T-1", event: "mention", running: false, kept: [] }],
      }),
    );
    const w = world([{}]);
    const board = await fakeBoard(w);
    const { log } = startWatch(board, ["--on", "mention", "--state", state]);
    await until(() => log.out.includes("listening on"), log);
    await pause(1_000);
    expect(w.claims).toEqual([]);
  }, 20_000);
});

describe("board.mjs watch --view --on assigned keeps no assigned job", () => {
  it("the file holds the mention kept during the view's run and no assigned job", async () => {
    const state = path.join(tempDir(), "watch.json");
    const w = world([{ assignee: AGENT.id }, { assignee: AGENT.id }], {
      sleep: 30_000,
      view: ["t1", "t2"],
    });
    const board = await fakeBoard(w);
    const watch = startWatch(board, ["--view", "Agent queue", "--jobs", "1", "--state", state]);
    await until(() => w.sessions.length === 1, watch.log);
    expect(w.sessions[0]).toMatchObject({ taskId: "t1", event: "assigned" });
    mention(w, "t1", "@Reis and this");
    board.ring();
    await until(() => workIn(state).length === 1, watch.log);
    expect(workIn(state)).toMatchObject([
      { taskId: "t1", event: null, running: true, kept: [{ what: "mention" }] },
    ]);
    watch.child.kill("SIGTERM");
    expect(await watch.exited).toBe(0);
    const saved = workIn(state);
    expect(saved.map((j) => j.taskId)).toEqual(["t1"]);
    expect(saved.filter((j) => j.event === "assigned")).toEqual([]);
  }, 30_000);
});

describe("board.mjs watch names what nobody works on", () => {
  it("a start with no --state names the tasks that name the agent and have no open run, without the ones that are over", async () => {
    const w = world([
      { assignee: AGENT.id },
      { assignee: AGENT.id },
      { assignee: AGENT.id, status: DONE },
      { assignee: PERSON.id },
      { assignee: AGENT.id },
    ]);
    w.runs.push({
      id: "x1",
      taskId: "t2",
      agentId: "u-bot",
      status: "running",
      control: null,
      startedAt: now(),
      updatedAt: now(),
      endedAt: null,
    });
    const board = await fakeBoard(w);
    const { log } = startWatch(board, ["--on", "assigned,mention"]);
    await until(() => log.out.includes("name me"), log);
    await pause(500);
    const said = log.out.split("\n").filter((l) => l.includes("name me"));
    expect(said).toEqual([
      "[watch] 2 tasks name me and nobody works on them: T-1, T-5. " +
        "I start one when it is assigned again or somebody mentions me on it.",
    ]);
    expect(w.claims).toEqual([]);
  }, 20_000);

  it("names ten at most, and leaves out the mention part when it does not listen for one", async () => {
    const w = world(Array.from({ length: 12 }, () => ({ assignee: AGENT.id })));
    const board = await fakeBoard(w);
    const { log } = startWatch(board, ["--on", "assigned"]);
    await until(() => log.out.includes("name me"), log);
    expect(log.out).toContain(
      "[watch] 12 tasks name me and nobody works on them: " +
        "T-1, T-2, T-3, T-4, T-5, T-6, T-7, T-8, T-9, T-10 and 2 more. " +
        "I start one when it is assigned again.\n",
    );
  }, 20_000);

  it("names nothing with no such task, and names its work in hand when it stops with no --state", async () => {
    const w = world([{}, {}], { sleep: 30_000 });
    assign(w, "t1");
    assign(w, "t2");
    const board = await fakeBoard(w);
    const { child, log, exited } = startWatch(board, ["--on", "assigned", "--jobs", "1"]);
    await until(() => w.sessions.length === 1, log);
    child.kill("SIGTERM");
    expect(await exited).toBe(0);
    expect(log.out).not.toContain("name me");
    expect(log.out).toContain(
      "not finished: T-1, T-2. With --state <file> I take them up on the next start.",
    );
  }, 20_000);
});
