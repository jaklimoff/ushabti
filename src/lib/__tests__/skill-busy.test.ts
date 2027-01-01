import { spawn } from "node:child_process";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

/**
 * `board.mjs` against a board that is busy, and against a stream that goes
 * quiet without closing.
 */
const BOARD_MJS = path.resolve(process.cwd(), "examples/skill/ushabti/board.mjs");

const ME = {
  agent: { id: "u-agent", name: "Scribe" },
  project: { id: "p1", name: "Demo", key: "T" },
};
const BOARD = {
  project: { id: "p1", name: "Demo", key: "T" },
  properties: [],
  members: [],
  tasks: [
    {
      id: "t1",
      key: "T-1",
      title: "One",
      values: {},
      checklist: [{ id: "c1", text: "Old words", done: false }],
    },
  ],
  runs: [],
  archived: [],
};

type Seen = { method: string; url: string }[];
/** Answers a request itself and returns true, or leaves it to the plain board. */
type Answer = (req: IncomingMessage, res: ServerResponse, seen: Seen) => boolean;

let server: Server | null = null;
let child: ReturnType<typeof spawn> | null = null;

afterEach(() => {
  child?.kill("SIGKILL");
  child = null;
  server?.close();
  server?.closeAllConnections();
  server = null;
});

async function fakeBoard(answer: Answer): Promise<{ url: string; seen: Seen }> {
  const seen: Seen = [];
  server = createServer((req, res) => {
    req.resume();
    req.on("end", () => {
      seen.push({ method: req.method ?? "", url: req.url ?? "" });
      if (answer(req, res, seen)) return;
      const url = req.url ?? "";
      const body =
        url === "/api/agent/me"
          ? ME
          : url === "/api/projects/p1/board"
            ? BOARD
            : url.startsWith("/api/projects/p1/activity")
              ? { entries: [], now: "2026-11-28T10:00:00.000Z" }
              : url === "/api/tasks/t1"
                ? { task: BOARD.tasks[0] }
                : url === "/api/checklist/c1"
                  ? { item: { id: "c1", text: "New words", done: false } }
                  : {};
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(body));
    });
  });
  await new Promise<void>((ready) => server!.listen(0, "127.0.0.1", ready));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}`, seen };
}

function runBoard(url: string, ...args: string[]) {
  return runWith({}, url, ...args);
}

function runWith(env: Record<string, string>, url: string, ...args: string[]) {
  return new Promise<{ code: number | null; out: string; err: string }>((done) => {
    const proc = spawn(process.execPath, [BOARD_MJS, ...args], {
      env: { ...process.env, USHABTI_URL: url, USHABTI_TOKEN: "ush_test", ...env },
    });
    let out = "";
    let err = "";
    proc.stdout.on("data", (chunk) => (out += chunk));
    proc.stderr.on("data", (chunk) => (err += chunk));
    proc.on("close", (code) => done({ code, out, err }));
  });
}

const count = (seen: Seen, method: string, url: string) =>
  seen.filter((s) => s.method === method && s.url === url).length;

function busy(res: ServerResponse, headers: Record<string, string>) {
  res.writeHead(503, { "Content-Type": "application/json", ...headers });
  res.end(JSON.stringify({ error: "The board is busy. Try again in a moment." }));
  return true;
}

describe("board.mjs on a busy board", () => {
  it("waits out a 503 with Retry-After on a read, and succeeds", async () => {
    const { url, seen } = await fakeBoard(
      (req, res, s) =>
        req.url === "/api/agent/me" &&
        count(s, "GET", "/api/agent/me") === 1 &&
        busy(res, { "Retry-After": "1" }),
    );
    const started = Date.now();
    const result = await runBoard(url, "me");
    expect(result.err).toBe("");
    expect(result.code).toBe(0);
    expect(result.out).toContain("Scribe on Demo (T)");
    expect(count(seen, "GET", "/api/agent/me")).toBe(2);
    expect(Date.now() - started).toBeGreaterThanOrEqual(900);
  });

  it("asks a read at most three times in all", async () => {
    const { url, seen } = await fakeBoard(
      (req, res) => req.url === "/api/agent/me" && busy(res, { "Retry-After": "0" }),
    );
    const result = await runBoard(url, "me");
    expect(result.code).toBe(1);
    expect(result.err).toContain("503");
    expect(count(seen, "GET", "/api/agent/me")).toBe(3);
  });

  it("sends a comment once, and fails", async () => {
    const { url, seen } = await fakeBoard(
      (req, res) => req.method === "POST" && busy(res, { "Retry-After": "1" }),
    );
    const result = await runBoard(url, "comment", "T-1", "Hello");
    expect(result.code).toBe(1);
    expect(result.err).toContain("503");
    expect(count(seen, "POST", "/api/tasks/t1/comments")).toBe(1);
  });

  it("does not ask again on a 503 with no Retry-After", async () => {
    const { url, seen } = await fakeBoard(
      (req, res) => req.url === "/api/agent/me" && busy(res, {}),
    );
    const result = await runBoard(url, "me");
    expect(result.code).toBe(1);
    expect(count(seen, "GET", "/api/agent/me")).toBe(1);
  });

  it("does not ask again on a 429", async () => {
    const { url, seen } = await fakeBoard((req, res) => {
      if (req.url !== "/api/agent/me") return false;
      res.writeHead(429, { "Content-Type": "application/json", "Retry-After": "1" });
      res.end(JSON.stringify({ error: "Too many tries." }));
      return true;
    });
    const result = await runBoard(url, "me");
    expect(result.code).toBe(1);
    expect(count(seen, "GET", "/api/agent/me")).toBe(1);
  });

  it("sends a checklist item's new words again, because they carry their base", async () => {
    const { url, seen } = await fakeBoard(
      (req, res, s) =>
        req.method === "PATCH" &&
        count(s, "PATCH", "/api/checklist/c1") === 1 &&
        busy(res, { "Retry-After": "0" }),
    );
    const result = await runBoard(url, "check-edit", "T-1", "1", "New words");
    expect(result.err).toBe("");
    expect(result.code).toBe(0);
    expect(count(seen, "PATCH", "/api/checklist/c1")).toBe(2);
  });
});

/** What a proxy says while no server is behind it. */
function away(res: ServerResponse, status = 503, body = "no available server", headers = {}) {
  res.writeHead(status, { "Content-Type": "text/plain", ...headers });
  res.end(body);
  return true;
}
const SHORT = { USHABTI_RESTART_WAIT_MS: "2000" };

describe("board.mjs on a board that restarts", () => {
  for (const [name, status, body] of [
    ["a plain text 503", 503, "no available server"],
    ["a 502 page", 502, "<html>Bad Gateway</html>"],
    ["an empty 503", 503, ""],
    ["a proxy's own JSON 503", 503, '{"message":"no healthy upstream"}'],
  ] as const) {
    it(`waits out ${name} on a read, and succeeds`, async () => {
      const { url, seen } = await fakeBoard(
        (req, res, s) =>
          req.url === "/api/agent/me" &&
          count(s, "GET", "/api/agent/me") <= 4 &&
          away(res, status, body),
      );
      const result = await runWith(SHORT, url, "me");
      expect(result.err).toBe("");
      expect(result.code).toBe(0);
      expect(result.out).toContain("Scribe on Demo (T)");
      expect(count(seen, "GET", "/api/agent/me")).toBe(5);
    });
  }

  it("gives up after the wait, exits 1 and says the board may be restarting", async () => {
    const { url, seen } = await fakeBoard((_req, res) => away(res));
    const started = Date.now();
    const result = await runWith({ USHABTI_RESTART_WAIT_MS: "500" }, url, "me");
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(result.code).toBe(1);
    expect(result.err.trim()).toBe(
      `Something in front of the board at ${url} answered, not the board: 503. The board may be restarting. If the board sits behind a gateway, set USHABTI_HEADERS_FILE.`,
    );
    expect(count(seen, "GET", "/api/agent/me")).toBeGreaterThan(2);
  });

  it("sends a comment once, and fails at once", async () => {
    const { url, seen } = await fakeBoard((req, res) => req.method === "POST" && away(res));
    const result = await runWith({ USHABTI_RESTART_WAIT_MS: "60000" }, url, "comment", "T-1", "Hi");
    expect(result.code).toBe(1);
    expect(result.err).toContain("The board may be restarting.");
    expect(count(seen, "POST", "/api/tasks/t1/comments")).toBe(1);
  });

  it("sends a checklist item's new words again, because they carry their base", async () => {
    const { url, seen } = await fakeBoard(
      (req, res, s) =>
        req.method === "PATCH" && count(s, "PATCH", "/api/checklist/c1") === 1 && away(res),
    );
    const result = await runWith(SHORT, url, "check-edit", "T-1", "1", "New words");
    expect(result.err).toBe("");
    expect(result.code).toBe(0);
    expect(count(seen, "PATCH", "/api/checklist/c1")).toBe(2);
  });

  it("asks once when a login answers, by a redirect or by a page", async () => {
    for (const [status, headers] of [
      [302, { Location: "https://login.example.com/" }],
      [200, {}],
      [504, {}],
    ] as const) {
      const { url, seen } = await fakeBoard((_req, res) =>
        away(res, status, "<html>Sign in</html>", headers),
      );
      const result = await runWith({ USHABTI_RESTART_WAIT_MS: "60000" }, url, "me");
      expect(result.code).toBe(1);
      expect(result.err).not.toContain("restarting");
      expect(seen).toHaveLength(1);
      server?.close();
    }
  });
});

describe("board.mjs watch on a silent stream", () => {
  it("drops a stream that says nothing after ready, and connects again", async () => {
    let streams = 0;
    let second: () => void = () => {};
    const again = new Promise<void>((done) => (second = done));
    const { url } = await fakeBoard((req, res) => {
      if (!req.url?.endsWith("/stream")) return false;
      streams++;
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.write("event: ready\ndata: {}\n\n");
      if (streams === 2) second();
      return true;
    });
    child = spawn(process.execPath, [BOARD_MJS, "watch", "--run", "exit 0"], {
      env: {
        ...process.env,
        USHABTI_URL: url,
        USHABTI_TOKEN: "ush_test",
        USHABTI_STREAM_IDLE_MS: "300",
      },
    });
    let out = "";
    child.stdout!.on("data", (chunk) => (out += chunk));
    child.stderr!.on("data", (chunk) => (out += chunk));
    await again;
    expect(streams).toBe(2);
    expect(out).toContain("the stream was silent for 0.3s; dropping it");
  }, 10_000);
});
