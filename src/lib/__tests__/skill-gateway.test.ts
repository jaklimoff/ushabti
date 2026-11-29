import { spawn } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

/**
 * Cloudflare Access and every SSO gateway answer a call with no browser
 * cookie by redirecting it to a login page. board.mjs follows no redirect and
 * says so in one sentence; the watcher keeps going and keeps its backoff.
 */
const BOARD_MJS = path.resolve(process.cwd(), "examples/skill/ushabti/board.mjs");

type Handler = (req: IncomingMessage, res: ServerResponse, url: string) => boolean | void;

const servers: Server[] = [];
const dirs: string[] = [];
const children: ReturnType<typeof spawn>[] = [];
afterEach(() => {
  for (const child of children.splice(0)) child.kill("SIGKILL");
  for (const server of servers.splice(0)) server.close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

async function serve(handler: (req: IncomingMessage, res: ServerResponse) => void) {
  const server = createServer((req, res) => {
    req.resume();
    req.on("end", () => handler(req, res));
  });
  servers.push(server);
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/** The login page a gateway sends everybody to, which counts its visitors. */
async function loginPage() {
  const hits: string[] = [];
  const url = await serve((req, res) => {
    hits.push(req.url ?? "");
    res.writeHead(200, { "Content-Type": "text/html" });
    res.end("<html>Sign in</html>");
  });
  return { url, hits };
}

const json = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
};

const BOARD = {
  project: { id: "p1", name: "Demo", key: "T" },
  properties: [],
  tasks: [{ id: "t1", key: "T-1", title: "One", values: {} }],
  runs: [{ id: "r1", taskId: "t1", status: "running" }],
  archived: [],
};

/** A board whose answers `special` may take over, path by path. */
function board(special: Handler) {
  return serve((req, res) => {
    const url = req.url ?? "";
    if (special(req, res, url)) return;
    if (url === "/api/agent/me")
      return json(res, 200, {
        agent: { id: "u-agent", name: "Reis" },
        project: { id: "p1", name: "Demo", key: "T" },
      });
    if (url === "/api/projects/p1/board") return json(res, 200, BOARD);
    if (url.startsWith("/api/projects/p1/activity")) return json(res, 200, { entries: [] });
    json(res, 200, {});
  });
}

function start(url: string, args: string[], script = BOARD_MJS) {
  const child = spawn(process.execPath, [script, ...args], {
    env: { ...process.env, USHABTI_URL: url, USHABTI_TOKEN: "ush_test" },
  });
  children.push(child);
  let output = "";
  child.stdout!.on("data", (chunk) => (output += chunk));
  child.stderr!.on("data", (chunk) => (output += chunk));
  const closed = new Promise<number | null>((done) => child.on("close", done));
  return { output: () => output, closed };
}

async function runBoard(url: string, args: string[], script?: string) {
  const run = start(url, args, script);
  const code = await run.closed;
  return { code, output: run.output() };
}

async function until(test: () => boolean, ms: number) {
  const end = Date.now() + ms;
  while (!test()) {
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 50));
  }
}

describe("a command behind a gateway", () => {
  it("me says what answered in one sentence, exits 1 and never visits the login page", async () => {
    const login = await loginPage();
    const url = await board((_req, res) => {
      res.writeHead(302, { Location: `${login.url}/cdn-cgi/access/login?redirect_url=secret` });
      res.end();
      return true;
    });
    const out = await runBoard(url, ["me"]);
    expect(out.code).toBe(1);
    const host = new URL(login.url).host;
    expect(out.output.trim()).toBe(
      `Something in front of the board at ${url} answered, not the board: 302 to ${host}. If the board sits behind a gateway, set USHABTI_HEADERS_FILE.`,
    );
    expect(out.output).not.toContain("secret");
    expect(out.output).not.toContain("    at ");
    expect(login.hits).toEqual([]);
  });

  it("names the status of a login page served without a redirect", async () => {
    const url = await board((_req, res) => {
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end("<html>Sign in</html>");
      return true;
    });
    const out = await runBoard(url, ["me"]);
    expect(out.code).toBe(1);
    expect(out.output.trim()).toBe(
      `Something in front of the board at ${url} answered, not the board: 200. If the board sits behind a gateway, set USHABTI_HEADERS_FILE.`,
    );
  });

  it("a redirect to the board's own host says to check USHABTI_URL", async () => {
    const url = await board((_req, res) => {
      res.writeHead(301, { Location: "https://127.0.0.1/api/agent/me" });
      res.end();
      return true;
    });
    const out = await runBoard(url, ["me"]);
    expect(out.code).toBe(1);
    expect(out.output).toContain("Check USHABTI_URL.");
    expect(out.output).not.toContain("Something in front");
  });

  it("a proxy's HTML 404 during a pause is not the run being gone", async () => {
    let reads = 0;
    const url = await board((req, res, path) => {
      if (path !== "/api/runs/r1") return false;
      if (req.method === "PATCH") {
        json(res, 200, { control: null });
        return true;
      }
      if (++reads === 1) {
        res.writeHead(404, { "Content-Type": "text/html" });
        res.end("<html>Not found</html>");
      } else json(res, 200, { run: { endedAt: null, control: "stop" } });
      return true;
    });
    const out = await runBoard(url, ["pause", "T-1", "--every", "1"]);
    expect(out.output).not.toContain("the run is gone");
    expect(out.output).toContain("control: stop");
    expect(out.code).toBe(0);
    expect(reads).toBe(2);
  });
});

describe("the watcher behind a gateway", () => {
  it("does not exit, says it once, and waits longer on each retry", async () => {
    const login = await loginPage();
    const url = await board((_req, res, path) => {
      if (!path.endsWith("/stream")) return false;
      res.writeHead(302, { Location: `${login.url}/login` });
      res.end();
      return true;
    });
    const watch = start(url, ["watch", "--run", "exit 0"]);
    let exited = false;
    void watch.closed.then(() => (exited = true));
    await until(() => watch.output().includes("reconnecting in 4s"), 15_000);
    expect(exited).toBe(false);
    const said = watch.output().split("Something in front of the board").length - 1;
    expect(said).toBe(1);
    const waits = [...watch.output().matchAll(/reconnecting in (\d+)s/g)].map((m) => m[1]);
    expect(waits).toEqual(["1", "2", "4"]);
    expect(login.hits).toEqual([]);
  }, 20_000);

  it("reads an OK answer that is not an event stream as a gateway", async () => {
    const url = await board((_req, res, path) => {
      if (!path.endsWith("/stream")) return false;
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end("<html>Sign in</html>");
      return true;
    });
    const watch = start(url, ["watch", "--run", "exit 0"]);
    await until(() => watch.output().includes("reconnecting in 2s"), 10_000);
    expect(watch.output()).toContain("answered, not the board: 200. If the board");
  }, 15_000);

  it("stops on the board's own JSON 401", async () => {
    const url = await board((_req, res, path) => {
      if (!path.endsWith("/stream")) return false;
      json(res, 401, { error: "Sign in first." });
      return true;
    });
    const out = await runBoard(url, ["watch", "--run", "exit 0"]);
    expect(out.code).toBe(1);
    expect(out.output).toContain("the board refused the token (401). Stopping.");
  }, 10_000);

  it("retries a JSON 503", async () => {
    let tries = 0;
    const url = await board((_req, res, path) => {
      if (!path.endsWith("/stream")) return false;
      tries++;
      json(res, 503, { error: "Starting." });
      return true;
    });
    const watch = start(url, ["watch", "--run", "exit 0"]);
    await until(() => tries >= 2, 10_000);
    expect(watch.output()).toContain("the stream broke: status 503");
    expect(watch.output()).not.toContain("Stopping");
  }, 15_000);
});

describe("update behind a gateway", () => {
  it("says Nothing changed and keeps both files", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "ushabti-gateway-"));
    dirs.push(dir);
    const script = path.join(dir, "board.mjs");
    copyFileSync(BOARD_MJS, script);
    writeFileSync(path.join(dir, "SKILL.md"), "old skill");
    const login = await loginPage();
    const url = await board((_req, res) => {
      res.writeHead(302, { Location: `${login.url}/login` });
      res.end();
      return true;
    });
    const out = await runBoard(url, ["update"], script);
    expect(out.code).toBe(1);
    expect(out.output.trim()).toBe(
      `Something in front of the board at ${url} answered, not the board: 302 to ${new URL(login.url).host}. If the board sits behind a gateway, set USHABTI_HEADERS_FILE. Nothing changed.`,
    );
    expect(readFileSync(script, "utf8")).toBe(readFileSync(BOARD_MJS, "utf8"));
    expect(readFileSync(path.join(dir, "SKILL.md"), "utf8")).toBe("old skill");
    expect(login.hits).toEqual([]);
  });
});
