import { spawn } from "node:child_process";
import { chmodSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

/** `board.mjs` left running for days: a request that never answers, a
    state file written whole or not at all, and a cursor that is no moment. */
const BOARD_MJS = path.resolve(process.cwd(), "examples/skill/ushabti/board.mjs");

const ME = {
  agent: { id: "u-agent", name: "Scribe" },
  project: { id: "p1", name: "Demo", key: "T" },
};
const NOW = "2026-12-19T12:00:00.000Z";

type Seen = { method: string; url: string }[];

const servers = new Set<Server>();
const children = new Set<ReturnType<typeof spawn>>();
const dirs = new Set<string>();

afterEach(() => {
  for (const child of children) child.kill("SIGKILL");
  children.clear();
  for (const server of servers) {
    server.closeAllConnections();
    server.close();
  }
  servers.clear();
  for (const dir of dirs) {
    try {
      chmodSync(path.join(dir, "watch.json"), 0o644);
    } catch {
      // No state file.
    }
    rmSync(dir, { recursive: true, force: true });
  }
  dirs.clear();
});

/** A board whose `hang` requests are read and never answered. */
async function fakeBoard(hang: (seen: Seen) => boolean) {
  const seen: Seen = [];
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    req.resume();
    req.on("end", () => {
      const url = req.url ?? "";
      seen.push({ method: req.method ?? "", url });
      if (hang(seen)) return;
      if (url.endsWith("/stream")) {
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        res.write("event: ready\ndata: {}\n\n");
        return;
      }
      let body: unknown = {};
      if (url === "/api/agent/me") body = ME;
      else if (url === "/api/projects/p1/board")
        body = { project: ME.project, tasks: [{ id: "t1", key: "T-1" }], runs: [], archived: [] };
      else if (url === "/api/projects/p1/activity") body = { entries: [], now: NOW };
      else if (url.startsWith("/api/projects/p1/activity?")) body = { entries: [] };
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(body));
    });
  });
  servers.add(server);
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}`, seen };
}

function runBoard(url: string, args: string[]) {
  const child = spawn(process.execPath, [BOARD_MJS, ...args], {
    env: {
      ...process.env,
      USHABTI_URL: url,
      USHABTI_TOKEN: "ush_test",
      USHABTI_REQUEST_TIMEOUT_MS: "300",
    },
  });
  children.add(child);
  let out = "";
  let err = "";
  child.stdout.on("data", (chunk) => (out += chunk));
  child.stderr.on("data", (chunk) => (err += chunk));
  const closed = new Promise<{ code: number | null }>((done) =>
    child.on("close", (code) => done({ code })),
  );
  return { child, closed, out: () => out, err: () => err };
}

const count = (seen: Seen, method: string, url: string) =>
  seen.filter((s) => s.method === method && s.url === url).length;

async function until(check: () => boolean, ms = 5_000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error("timed out waiting");
    await new Promise((done) => setTimeout(done, 25));
  }
}

describe("board.mjs on a board that never answers", () => {
  it("gives up on a read after the timeout, reads once more, and succeeds", async () => {
    const { url, seen } = await fakeBoard((s) => count(s, "GET", "/api/agent/me") === 1);
    const run = runBoard(url, ["me"]);
    const { code } = await run.closed;
    expect(run.err()).toBe("");
    expect(code).toBe(0);
    expect(run.out()).toContain("Scribe on Demo (T)");
    expect(count(seen, "GET", "/api/agent/me")).toBe(2);
  });

  it("fails a read that never answers, and says why", async () => {
    const { url, seen } = await fakeBoard(() => true);
    const started = Date.now();
    const run = runBoard(url, ["me"]);
    const { code } = await run.closed;
    expect(code).toBe(1);
    expect(run.err()).toContain("did not answer: no answer in 0.3s");
    expect(count(seen, "GET", "/api/agent/me")).toBe(2);
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  it("never sends a write twice", async () => {
    const { url, seen } = await fakeBoard((s) => s.at(-1)?.method === "POST");
    const run = runBoard(url, ["comment", "T-1", "the tests pass"]);
    const { code } = await run.closed;
    expect(code).toBe(1);
    expect(run.err()).toContain("did not answer: no answer in 0.3s");
    expect(count(seen, "POST", "/api/tasks/t1/comments")).toBe(1);
  });
});

describe("board.mjs watch --state", () => {
  function stateDir() {
    const dir = mkdtempSync(path.join(os.tmpdir(), "ushabti-survives-"));
    dirs.add(dir);
    return dir;
  }

  it("writes the state to a temporary file and renames it over the old one", async () => {
    const dir = stateDir();
    const state = path.join(dir, "watch.json");
    writeFileSync(state, JSON.stringify({ projectId: "p1", cursor: NOW, seen: [], old: true }));
    // Written in place, a file nobody may write to fails. Renamed over, it is replaced.
    chmodSync(state, 0o444);
    const { url } = await fakeBoard(() => false);
    const run = runBoard(url, ["watch", "--run", "exit 0", "--state", state]);
    await until(() => !JSON.parse(readFileSync(state, "utf8")).old);
    expect(run.out()).not.toContain("could not write");
    expect(JSON.parse(readFileSync(state, "utf8"))).toMatchObject({ projectId: "p1", cursor: NOW });
    expect(readdirSync(dir)).toEqual(["watch.json"]);
  });

  it("drops a saved cursor that is not a moment, with a warning, and starts from now", async () => {
    const dir = stateDir();
    const state = path.join(dir, "watch.json");
    writeFileSync(state, JSON.stringify({ projectId: "p1", cursor: "not a moment", seen: [] }));
    const { url, seen } = await fakeBoard(() => false);
    const run = runBoard(url, ["watch", "--run", "exit 0", "--state", state]);
    await until(() => seen.some((s) => s.url.startsWith("/api/projects/p1/activity?")));
    await until(() => JSON.parse(readFileSync(state, "utf8")).cursor === NOW);
    expect(run.out()).toContain("holds a cursor that is not a moment, so I start from now");
    expect(run.out()).not.toContain("could not read the feed");
    expect(count(seen, "GET", "/api/projects/p1/activity")).toBe(1);
  });
});
