import { spawn } from "node:child_process";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

/**
 * With no --goal the watcher gives each wake the job its event asks for: an
 * assigned task is done, a mention is answered, only a created task is
 * refined. A claim puts the same words on the run as in the prompt. An answer
 * puts none: the run keeps the goal of the work that asked, and the prompt
 * names that goal, with and without --goal.
 */
const BOARD_MJS = path.resolve(process.cwd(), "examples/skill/ushabti/board.mjs");

const JOBS = {
  assigned: "do the task as its description and checklist ask",
  mention: "do what the person who mentioned you asks",
  created:
    "refine the task so that a developer or an agent can start it, and give it a title that says what it is",
  reply: "go on with the task, using the answer",
} as const;
type Event = keyof typeof JOBS;

const FIRST: Record<Event, string> = {
  assigned: "Task T-1 on the Ushabti board was just assigned to you.",
  mention: "A person mentioned you in the title of task T-1 on the Ushabti board.",
  created: "A person just created task T-1 on the Ushabti board.",
  reply: "A person answered the question you asked on task T-1 on the Ushabti board.",
};

const ME = {
  agent: { id: "a1", name: "Scribe" },
  project: { id: "p1", name: "Demo", key: "T" },
};
const BOARD = {
  project: { id: "p1", name: "Demo", key: "T" },
  tasks: [{ id: "t1", key: "T-1", values: {} }],
  properties: [],
  runs: [],
  archived: [],
};
const HUMAN = { id: "u1", kind: "human" };

/** The one feed line that wakes the watcher for each event. */
function lineFor(event: Event) {
  const base = { id: "e1", taskId: "t1", taskKey: "T-1", actor: HUMAN };
  const at = "2026-01-01T00:00:01.000Z";
  if (event === "reply")
    return { ...base, kind: "comment", data: { commentId: "c2" }, createdAt: at };
  const title = event === "mention" ? "@Scribe fix the footer" : "Fix the footer";
  const assigneeIds = event === "assigned" ? ["a1"] : [];
  return { ...base, kind: "created", data: { title, assigneeIds }, createdAt: at };
}

/** A task whose run waits on the agent's question, and a person's answer. */
const WAITING_TASK = {
  id: "t1",
  key: "T-1",
  title: "Fix the footer",
  description: "",
  run: {
    id: "r1",
    agent: { id: "a1", name: "Scribe" },
    status: "waiting",
    updatedAt: "2026-01-01T00:00:00.500Z",
  },
  comments: [
    {
      id: "c1",
      author: { id: "a1", kind: "agent" },
      body: "Which footer?",
      createdAt: "2026-01-01T00:00:00.400Z",
    },
    { id: "c2", author: HUMAN, body: "The blue one.", createdAt: "2026-01-01T00:00:01.000Z" },
  ],
};

let server: Server | null = null;

afterEach(() => {
  server?.closeAllConnections();
  server?.close();
  server = null;
});

type Write = { method: string; body: unknown };

/** The goal of the run that asked, which another watcher claimed. */
const ASKED = "answer the people who mention you";

/** A board that wakes the watcher once for `event`, and keeps each run write. */
async function fakeBoard(event: Event, writes: Write[], asked = ASKED) {
  server = createServer((req: IncomingMessage, res: ServerResponse) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      const url = req.url ?? "";
      if (url === "/api/projects/p1/stream") {
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        res.write("event: ready\ndata: {}\n\n");
        return;
      }
      const writesRun = url === "/api/tasks/t1/run" || url === "/api/runs/r1";
      if (writesRun && req.method !== "GET")
        writes.push({ method: req.method ?? "", body: raw ? JSON.parse(raw) : null });
      let body: unknown = {};
      if (url === "/api/agent/me") body = ME;
      else if (url === "/api/projects/p1/board") body = BOARD;
      else if (url === "/api/projects/p1/activity") body = { now: "2026-01-01T00:00:00.000Z" };
      else if (url.startsWith("/api/projects/p1/activity?")) body = { entries: [lineFor(event)] };
      else if (url === "/api/projects/p1/agent-rules") body = { rules: null };
      else if (url === "/api/tasks/t1") body = { task: WAITING_TASK };
      else if (url === "/api/tasks/t1/run") body = { run: { id: "r1" }, rules: null };
      else if (url === "/api/runs/r1")
        body = { run: { id: "r1", goal: asked, status: "done", endedAt: "x" } };
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(body));
    });
  });
  await new Promise<void>((ready) => server!.listen(0, "127.0.0.1", ready));
  const { port } = server.address() as AddressInfo;
  return `http://127.0.0.1:${port}`;
}

function watch(url: string, args: string[]) {
  return new Promise<{ code: number | null; out: string; err: string }>((done) => {
    const child = spawn(
      process.execPath,
      [BOARD_MJS, "watch", "--once", "--run", "printf '%s\\n' {prompt}", ...args],
      { env: { ...process.env, USHABTI_URL: url, USHABTI_TOKEN: "ush_test" } },
    );
    let out = "";
    let err = "";
    child.stdout.on("data", (chunk) => (out += chunk));
    child.stderr.on("data", (chunk) => (err += chunk));
    child.on("close", (code) => done({ code, out, err }));
  });
}

/** Each goal the run on the board was told, in order. The last one shows. */
const goalsOf = (writes: Write[]) =>
  writes
    .map((w) => (w.body as { goal?: string } | null)?.goal)
    .filter((goal): goal is string => typeof goal === "string");

/** The report that wakes the waiting run. */
const WAKE = { method: "PATCH", body: { status: "running", step: "Reading the answer" } };

/** The trigger that hears each event; a reply is heard whatever --on says. */
const ON: Record<Event, string> = {
  assigned: "assigned",
  mention: "mention",
  created: "created",
  reply: "mention",
};

describe("the job of a wake with no --goal", () => {
  for (const event of Object.keys(JOBS) as Event[]) {
    it(`${event}: the prompt holds its own job, and a claim puts it on the run`, async () => {
      const writes: Write[] = [];
      // For a reply: only a run that asked with an empty goal gives its default job.
      const url = await fakeBoard(event, writes, "");
      const result = await watch(url, ["--on", ON[event]]);
      expect(result.code).toBe(0);
      expect(result.out).toContain(`[T-1] ${FIRST[event]}`);
      expect(result.out).toContain(`Your job: ${JOBS[event]}. Read `);
      for (const other of Object.keys(JOBS) as Event[]) {
        if (other !== event) expect(result.out).not.toContain(JOBS[other]);
      }
      expect(goalsOf(writes)).toEqual(event === "reply" ? [] : [JOBS[event]]);
      if (event === "reply") expect(writes[0]).toEqual(WAKE);
    }, 20_000);
  }

  for (const event of ["created", "assigned", "mention"] as const) {
    it(`the answer to a run claimed for ${event} goes on with that job`, async () => {
      const writes: Write[] = [];
      await watch(await fakeBoard(event, writes), ["--on", event]);
      server?.closeAllConnections();
      server?.close();
      const claimed = writes.length;
      const goal = goalsOf(writes).at(-1);
      expect(goal).toBe(JOBS[event]);
      const result = await watch(await fakeBoard("reply", writes, goal), ["--on", event]);
      expect(result.out).toContain(
        `[T-1] ${FIRST.reply} Read the newest comments before anything else. Your job: ${JOBS[event]}. Read `,
      );
      expect(result.out).not.toContain(JOBS.reply);
      expect(writes[claimed]).toEqual(WAKE);
      expect(goalsOf(writes).at(-1)).toBe(JOBS[event]);
    }, 20_000);
  }

  it("the answer to a run claimed with a --goal gives that goal", async () => {
    const writes: Write[] = [];
    const result = await watch(await fakeBoard("reply", writes), ["--on", "mention"]);
    expect(result.out).toContain(`Your job: ${ASKED}. Read `);
    expect(result.out).not.toContain(JOBS.reply);
    expect(goalsOf(writes)).toEqual([]);
  }, 20_000);
});

describe("a --goal that is given", () => {
  for (const event of ["assigned", "mention", "created"] as const) {
    it(`${event}: wins in the prompt, and on the run a claim opens`, async () => {
      const writes: Write[] = [];
      const url = await fakeBoard(event, writes);
      const result = await watch(url, ["--on", ON[event], "--goal", "write the release notes"]);
      expect(result.code).toBe(0);
      expect(result.out).toContain("Your job: write the release notes. Read ");
      for (const job of Object.values(JOBS)) expect(result.out).not.toContain(job);
      expect(goalsOf(writes)).toEqual(["write the release notes"]);
    }, 20_000);
  }

  const answerWith = async (goal: string, asked: string) => {
    const writes: Write[] = [];
    const url = await fakeBoard("reply", writes, asked);
    const result = await watch(url, ["--on", "mention", "--goal", goal]);
    expect(result.code).toBe(0);
    expect(writes[0]).toEqual(WAKE);
    expect(goalsOf(writes)).toEqual([]);
    return result.out;
  };

  it("reply: the goal of the run that asked wins in the prompt, and nothing is put on the run", async () => {
    const out = await answerWith("write the release notes", ASKED);
    expect(out).toContain(`Your job: ${ASKED}. Read `);
    expect(out).not.toContain("write the release notes");
  }, 20_000);

  it("reply: a goal over 200 characters reaches its own watcher in full", async () => {
    const goal = ` ${"write the notes of the release ".repeat(10)}to the end `;
    // As the claim cuts it and the server trims it.
    const out = await answerWith(goal, `${goal.slice(0, 197)}…`.trim());
    expect(out).toContain(`Your job: ${goal}. Read `);
  }, 20_000);

  it("reply: a run that asked with no goal gives the default job", async () => {
    const out = await answerWith("write the release notes", "");
    expect(out).toContain(`Your job: ${JOBS.reply}. Read `);
  }, 20_000);
});

describe("the jobs", () => {
  it("each stays under the 200 characters a run's goal keeps", () => {
    for (const job of Object.values(JOBS)) expect(job.length).toBeLessThan(200);
  });
});
