import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

/**
 * `board.mjs watch` hears every answer, mention and assignment, also when the
 * board stumbles for a moment: an answer that comes while the asking session
 * is still ending, a claim the board answers 503 or never answers, a task
 * read that fails once, and a SIGTERM that lands while a claim is out.
 */
const BOARD_MJS = path.resolve(process.cwd(), "examples/skill/ushabti/board.mjs");
const AGENT = { id: "u-agent", name: "Reis" };
const PERSON = { id: "u-ada", name: "Ada", kind: "human" as const };

type Comment = {
  id: string;
  body: string;
  createdAt: string;
  author: { id: string; name: string; kind: "human" | "agent" };
};
type Run = {
  id: string;
  taskId: string;
  status: string;
  agent: { id: string; name: string };
  updatedAt: string;
  endedAt: string | null;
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
/** What one claim answers: at once, a 503, a proxy's own 503, or a run that lands after the client gave up. */
type ClaimWay = "ok" | "busy" | "slow" | "proxy";

type World = {
  comments: Comment[];
  run: Run | null;
  feed: Entry[];
  claims: ClaimWay[];
  claimTimes: number[];
  /** How many reads of the task fail before one answers. */
  taskFails: number;
  /** How many reads of the task find no board at all: the connection closes unanswered. */
  taskDrops: number;
  /** The task was deleted: every read of it answers 404. */
  taskGone: boolean;
  sessions: { event: string; run: string }[];
  /** How many wakes of a run meet a proxy with no board behind it. */
  wakeFails: number;
  /** Every call meets a proxy with no board behind it. */
  away: boolean;
  /** Asked of the session: write a question, then wait this long. */
  asks: boolean;
  onClaim?: () => void;
  ring: () => void;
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
  const dir = mkdtempSync(path.join(os.tmpdir(), "ushabti-hears-"));
  made.add(dir);
  return dir;
};

/** The harness: says which session it is, and asks a question when told to. */
function sessionScript() {
  const file = path.join(tempDir(), "session.mjs");
  writeFileSync(
    file,
    `const url = process.env.USHABTI_URL;
const said = await fetch(url + "/test/session?event=" + process.argv[2] + "&run=" + process.env.USHABTI_RUN, { method: "POST" });
const plan = await said.json();
if (plan.ask) await fetch(url + "/test/ask", { method: "POST" });
await new Promise((done) => setTimeout(done, plan.sleep ?? 0));
`,
  );
  return file;
}

const T0 = Date.now();
const at = (ms: number) => new Date(T0 + ms).toISOString();
const now = () => new Date().toISOString();

function line(id: string, kind: string, data: Record<string, unknown>, ms: number): Entry {
  return {
    id,
    kind,
    taskId: "t1",
    taskKey: "T-1",
    data,
    createdAt: at(ms),
    actor: PERSON,
  };
}

function world(over: Partial<World> = {}): World {
  return {
    comments: [],
    run: null,
    feed: [],
    claims: [],
    claimTimes: [],
    taskFails: 0,
    taskDrops: 0,
    taskGone: false,
    wakeFails: 0,
    away: false,
    sessions: [],
    asks: false,
    ring: () => {},
    ...over,
  };
}

/** A board that keeps one task, T-1, and its one run, in `w`. */
async function fakeBoard(w: World) {
  const streams = new Set<ServerResponse>();
  w.ring = () => {
    for (const s of streams) s.write("event: change\ndata: {}\n\n");
  };
  const json = (res: ServerResponse, status: number, body: unknown, headers = {}) => {
    res.writeHead(status, { "Content-Type": "application/json", ...headers });
    res.end(JSON.stringify(body));
  };
  const noServer = (res: ServerResponse) => {
    res.writeHead(503, { "Content-Type": "text/plain" });
    res.end("no available server");
  };
  const openRun = (): Run => {
    w.run = {
      id: `r${w.claimTimes.length}`,
      taskId: "t1",
      status: "running",
      agent: { id: AGENT.id, name: AGENT.name },
      updatedAt: now(),
      endedAt: null,
    };
    return w.run;
  };
  const handle = (req: IncomingMessage, res: ServerResponse, raw: string) => {
    const url = req.url ?? "";
    const method = req.method ?? "GET";
    if (w.away) return noServer(res);
    if (url.endsWith("/stream")) {
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.write("event: ready\ndata: {}\n\n");
      streams.add(res);
      req.on("close", () => streams.delete(res));
      return;
    }
    if (url === "/api/agent/me")
      return json(res, 200, { agent: AGENT, project: { id: "p1", name: "Demo", key: "T" } });
    if (url === "/api/projects/p1/activity") return json(res, 200, { entries: [], now: at(0) });
    if (url.startsWith("/api/projects/p1/activity?")) {
      const after = new URL(url, "http://x").searchParams.get("after") ?? "";
      return json(res, 200, { entries: w.feed.filter((e) => e.createdAt > after) });
    }
    if (url === "/api/tasks/t1/run" && method === "POST") {
      w.claimTimes.push(Date.now());
      w.onClaim?.();
      const way = w.claims.shift() ?? "ok";
      if (way === "busy") return json(res, 503, { error: "Busy." }, { "Retry-After": "1" });
      if (way === "proxy") return noServer(res);
      if (w.run && !w.run.endedAt) return json(res, 409, { error: "Another run is open." });
      const run = openRun();
      if (way === "slow") return void setTimeout(() => json(res, 201, { run }), 1_500);
      return json(res, 201, { run });
    }
    if (url === "/api/tasks/t1") {
      if (w.taskDrops > 0) {
        w.taskDrops--;
        return void req.socket.destroy();
      }
      if (w.taskGone) return json(res, 404, { error: "Task not found." });
      if (w.taskFails > 0) {
        w.taskFails--;
        return json(res, 500, { error: "Down for a moment." });
      }
      return json(res, 200, {
        task: {
          id: "t1",
          key: "T-1",
          title: "One",
          description: "",
          comments: w.comments,
          run: w.run,
        },
      });
    }
    if (w.run && url === `/api/runs/${w.run.id}`) {
      if (method === "GET") return json(res, 200, { run: w.run });
      if (w.run.endedAt) return json(res, 409, { error: "The run is over." });
      const patch = JSON.parse(raw || "{}");
      if (patch.step === "Reading the answer" && w.wakeFails > 0) {
        w.wakeFails--;
        return noServer(res);
      }
      if (patch.status) {
        w.run.status = patch.status;
        w.run.updatedAt = now();
        if (["done", "failed", "lost", "stopped"].includes(patch.status)) w.run.endedAt = now();
      }
      return json(res, 200, { run: w.run, control: null });
    }
    if (url.startsWith("/test/session")) {
      const q = new URL(url, "http://x").searchParams;
      const event = q.get("event") ?? "";
      w.sessions.push({ event, run: q.get("run") ?? "" });
      return json(res, 200, w.asks && event !== "reply" ? { ask: true, sleep: 1_200 } : {});
    }
    if (url === "/test/ask") {
      // `ask`: the question, the run waits, and a person answers at once.
      w.comments.push({
        id: "c-q",
        body: "Which one?",
        createdAt: now(),
        author: { ...AGENT, kind: "agent" },
      });
      w.run!.status = "waiting";
      w.run!.updatedAt = now();
      setTimeout(() => {
        const answer = { id: "c-a", body: "The first.", createdAt: now(), author: PERSON };
        w.comments.push(answer);
        w.feed.push({
          ...line("a-answer", "comment", { commentId: "c-a", action: "created" }, 0),
          createdAt: answer.createdAt,
        });
        w.ring();
      }, 30);
      return json(res, 200, {});
    }
    return json(res, 404, { error: `No ${method} ${url}` });
  };
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => handle(req, res, raw));
  });
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  const one: { server: Server; child?: ReturnType<typeof spawn> } = { server };
  live.add(one);
  return { one, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}

function startWatch(
  board: Awaited<ReturnType<typeof fakeBoard>>,
  args: string[] = [],
  env: Record<string, string> = {},
) {
  const child = spawn(
    process.execPath,
    [
      BOARD_MJS,
      "watch",
      "--on",
      "assigned,mention",
      "--run",
      `node ${sessionScript()} {event}`,
      ...args,
    ],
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

const mention = (ms = 1_000) => {
  const comment = { id: "c-m", body: "@Reis have a look", createdAt: at(ms), author: PERSON };
  return {
    comment,
    entry: line("a-mention", "comment", { commentId: "c-m", action: "created" }, ms),
  };
};

describe("board.mjs watch, when the answer is quick", () => {
  it("an answer sent before the asking session has ended starts a reply", async () => {
    const { comment, entry } = mention();
    const w = world({ comments: [comment], feed: [entry], asks: true });
    const board = await fakeBoard(w);
    const { log } = startWatch(board);
    await until(() => w.sessions.some((s) => s.event === "reply"), log);
    // The line came while the session was ending, and the end found it.
    expect(w.sessions.map((s) => s.event)).toEqual(["mention", "reply"]);
    expect(w.sessions[1].run).toBe(w.sessions[0].run);
  }, 20_000);
});

describe("board.mjs watch, when a claim stumbles", () => {
  it("a mention whose claim answers 503 once is claimed on a later try", async () => {
    const { comment, entry } = mention();
    const w = world({ comments: [comment], feed: [entry], claims: ["busy", "ok"] });
    const board = await fakeBoard(w);
    // A pause of its own longer than Retry-After: the board's word wins.
    const { log } = startWatch(board, [], { USHABTI_WATCH_RETRY_MS: "5000" });
    await until(() => w.sessions.length === 1, log);
    expect(w.sessions[0].event).toBe("mention");
    expect(w.claimTimes).toHaveLength(2);
    const gap = w.claimTimes[1] - w.claimTimes[0];
    expect(gap).toBeGreaterThanOrEqual(900);
    expect(gap).toBeLessThan(3_000);
    expect(log.out).toContain("T-1: could not claim it (503: Busy.); trying again in 1s");
  }, 20_000);

  it("a mention whose first claims meet a proxy's 503 is claimed once the board is back", async () => {
    const { comment, entry } = mention();
    const w = world({ comments: [comment], feed: [entry], claims: ["proxy", "proxy", "ok"] });
    const board = await fakeBoard(w);
    const { log } = startWatch(board);
    await until(() => w.sessions.length === 1, log);
    expect(w.sessions[0].event).toBe("mention");
    expect(w.claimTimes).toHaveLength(3);
    expect(log.out).toContain("The board may be restarting.");
    expect(log.out).toContain("trying again in 0.1s");
    expect(log.out).toContain("trying again in 0.2s");
    expect(log.out).not.toContain("left alone");
  }, 20_000);

  it("a claim is tried six times against a proxy's 503, and then left", async () => {
    const { comment, entry } = mention();
    const w = world({ comments: [comment], feed: [entry], claims: Array(9).fill("proxy") });
    const board = await fakeBoard(w);
    const { log } = startWatch(board, [], { USHABTI_WATCH_RETRY_MS: "10" });
    await until(() => log.out.includes("T-1: left alone"), log);
    expect(w.claimTimes).toHaveLength(6);
  }, 20_000);

  it("a reply whose wake meets a proxy's 503 is sent again", async () => {
    const { comment, entry } = mention();
    const w = world({ comments: [comment], feed: [entry], asks: true, wakeFails: 1 });
    const board = await fakeBoard(w);
    const { log } = startWatch(board);
    await until(() => w.sessions.some((s) => s.event === "reply"), log);
    expect(w.sessions[1].run).toBe(w.sessions[0].run);
    expect(log.out).toContain("T-1: could not say it reads the answer");
  }, 20_000);

  it("a stop while the board is away does not wait for it", async () => {
    const { comment, entry } = mention();
    const w = world({ comments: [comment], feed: [entry], asks: true });
    const board = await fakeBoard(w);
    const { child, log, exited } = startWatch(board);
    await until(() => w.sessions.length === 1, log);
    w.away = true;
    const from = Date.now();
    child.kill("SIGTERM");
    expect(await exited).toBe(0);
    expect(Date.now() - from).toBeLessThan(5_000);
  }, 20_000);

  it("a claim that timed out but landed is the agent's own run", async () => {
    const { comment, entry } = mention();
    const w = world({ comments: [comment], feed: [entry], claims: ["slow"] });
    const board = await fakeBoard(w);
    const { log } = startWatch(board, [], { USHABTI_REQUEST_TIMEOUT_MS: "500" });
    await until(() => w.sessions.length === 1, log);
    // The second try met its own run, and took it rather than leaving it.
    expect(w.claimTimes).toHaveLength(2);
    expect(w.sessions[0]).toEqual({ event: "mention", run: "r1" });
    expect(log.out).not.toContain("left alone");
  }, 20_000);

  it("a refusal is not tried again", async () => {
    const { comment, entry } = mention();
    const w = world({ comments: [comment], feed: [entry] });
    w.run = {
      id: "r-other",
      taskId: "t1",
      status: "running",
      agent: { id: "u-other", name: "Other" },
      updatedAt: at(0),
      endedAt: null,
    };
    const board = await fakeBoard(w);
    const { log } = startWatch(board);
    await until(() => log.out.includes("T-1: left alone (409"), log);
    await new Promise((done) => setTimeout(done, 500));
    expect(w.claimTimes).toHaveLength(1);
    expect(w.sessions).toEqual([]);
  }, 20_000);
});

describe("board.mjs watch, when a task read fails", () => {
  it("a feed line whose task read fails once is handled later", async () => {
    const { comment, entry } = mention();
    const w = world({ comments: [comment], feed: [entry], taskFails: 1 });
    const board = await fakeBoard(w);
    const { log } = startWatch(board);
    await until(() => w.sessions.length === 1, log);
    expect(w.sessions[0].event).toBe("mention");
    expect(log.out).toContain("could not read T-1: 500: Down for a moment.; I try again");
  }, 20_000);

  it("a feed line whose task read fails once is handled after a restart with --state", async () => {
    const state = path.join(tempDir(), "watch.json");
    const { comment, entry } = mention();
    // A later line moves the cursor past the overlap, so only the state can bring the first back.
    const later = line("a-later", "value", { propertyId: "p-status", type: "select" }, 11_000);
    const w = world({ comments: [comment], feed: [entry, later], taskFails: 1 });
    const first = await fakeBoard(w);
    const one = startWatch(first, ["--state", state], { USHABTI_WATCH_RETRY_MS: "600000" });
    await until(() => {
      try {
        return JSON.parse(readFileSync(state, "utf8")).owed?.length === 1;
      } catch {
        return false;
      }
    }, one.log);
    one.child.kill("SIGKILL");
    await one.exited;
    expect(w.sessions).toEqual([]);
    expect(JSON.parse(readFileSync(state, "utf8")).cursor).toBe(later.createdAt);

    const second = await fakeBoard(w);
    const two = startWatch(second, ["--state", state]);
    await until(() => w.sessions.length === 1, two.log);
    expect(w.sessions[0].event).toBe("mention");
    await until(() => JSON.parse(readFileSync(state, "utf8")).owed?.length === 0, two.log);
  }, 30_000);

  it("a line is not given up while the board cannot be reached at all", async () => {
    const { comment, entry } = mention();
    // A read is sent twice when its connection drops, so this is six passes
    // that never reach the board: more than the five tries a line has.
    const w = world({ comments: [comment], feed: [entry], taskDrops: 12 });
    const board = await fakeBoard(w);
    const { log } = startWatch(board);
    await until(() => w.sessions.length === 1, log, 20_000);
    expect(w.sessions[0].event).toBe("mention");
    expect(log.out).not.toContain("let it go");
  }, 30_000);

  it("a line about a task that is gone is let go at once", async () => {
    const { comment, entry } = mention();
    const w = world({ comments: [comment], feed: [entry], taskGone: true });
    const board = await fakeBoard(w);
    const { log } = startWatch(board);
    await until(() => log.out.includes("and never will"), log);
    await new Promise((done) => setTimeout(done, 1_000));
    expect(log.out).not.toContain("I try again");
    expect(w.sessions).toEqual([]);
  }, 20_000);

  it("a line that keeps failing lets the lines after it through, and is let go", async () => {
    const { comment, entry } = mention();
    const assigned = line(
      "a-assigned",
      "value",
      { propertyId: "p-who", type: "person", personId: AGENT.id },
      2_000,
    );
    const w = world({ comments: [comment], feed: [entry, assigned], taskFails: 1_000 });
    const board = await fakeBoard(w);
    const { log } = startWatch(board);
    await until(() => w.sessions.some((s) => s.event === "assigned"), log);
    await until(() => log.out.includes("could not read T-1 5 times, so I let it go"), log);
    expect(w.sessions.map((s) => s.event)).toEqual(["assigned"]);
  }, 20_000);
});

describe("board.mjs watch, stopped while it claims", () => {
  it("SIGTERM during a claim starts no session and leaves no open run", async () => {
    const { comment, entry } = mention();
    const w = world({ comments: [comment], feed: [entry], claims: ["slow"] });
    const board = await fakeBoard(w);
    const { child, log, exited } = startWatch(board);
    w.onClaim = () => child.kill("SIGTERM");
    expect(await exited).toBe(0);
    expect(w.claimTimes).toHaveLength(1);
    expect(w.sessions).toEqual([]);
    expect(w.run?.status, log.out).toBe("lost");
    expect(w.run?.endedAt).not.toBeNull();
  }, 20_000);

  it("SIGTERM in the pause after a claim that timed out but landed closes that run", async () => {
    const { comment, entry } = mention();
    const w = world({ comments: [comment], feed: [entry], claims: ["slow"] });
    const board = await fakeBoard(w);
    const { child, log, exited } = startWatch(board, [], {
      USHABTI_REQUEST_TIMEOUT_MS: "500",
      USHABTI_WATCH_RETRY_MS: "60000",
    });
    await until(() => log.out.includes("T-1: could not claim it"), log);
    child.kill("SIGTERM");
    expect(await exited).toBe(0);
    expect(w.claimTimes).toHaveLength(1);
    expect(w.sessions).toEqual([]);
    expect(w.run?.status, log.out).toBe("lost");
  }, 20_000);
});
