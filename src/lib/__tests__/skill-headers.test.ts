import { spawn } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

/**
 * A board behind a gateway takes headers from USHABTI_HEADERS_FILE or
 * USHABTI_HEADERS. They go to the board's own origin and nowhere else, and
 * no message ever prints a value.
 */
const BOARD_MJS = path.resolve(process.cwd(), "examples/skill/ushabti/board.mjs");
const SECRET = "s3cret-value-9f2";

const servers: Server[] = [];
const dirs: string[] = [];
const children: ReturnType<typeof spawn>[] = [];
afterEach(() => {
  for (const child of children.splice(0)) child.kill("SIGKILL");
  for (const server of servers.splice(0)) server.close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir() {
  const dir = mkdtempSync(path.join(tmpdir(), "ushabti-headers-"));
  dirs.push(dir);
  return dir;
}

function headerFile(text: string) {
  const file = path.join(tempDir(), "gate.headers");
  writeFileSync(file, text);
  return file;
}

type Seen = { method: string; url: string; headers: IncomingMessage["headers"] };

async function serve(handler: (req: IncomingMessage, res: ServerResponse, body: string) => void) {
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => handler(req, res, Buffer.concat(chunks).toString()));
  });
  servers.push(server);
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

const json = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
};

const BOARD = {
  project: { id: "p1", name: "Demo", key: "T" },
  properties: [],
  members: [],
  tasks: [{ id: "t1", key: "T-1", title: "One", values: {} }],
  runs: [{ id: "r1", taskId: "t1", status: "running" }],
  archived: [],
};

/**
 * A board behind a gate: a call whose X-Gate is not `gate()` goes to a login
 * page, as Cloudflare Access sends it. `bucket` is where attachments go.
 */
async function gatedBoard({
  gate = (_path: string): string => "1",
  bucket = "",
}: { gate?: (path: string) => string; bucket?: string } = {}) {
  const seen: Seen[] = [];
  const url = await serve((req, res, body) => {
    const path = req.url ?? "";
    seen.push({ method: req.method!, url: path, headers: req.headers });
    if (req.headers["x-gate"] !== gate(path)) {
      res.writeHead(302, { Location: "https://login.example.test/cdn-cgi/access/login" });
      return res.end();
    }
    if (path === "/api/agent/me")
      return json(res, 200, {
        agent: { id: "u-agent", name: "Reis" },
        project: { id: "p1", name: "Demo", key: "T" },
      });
    if (path === "/api/projects/p1/board") return json(res, 200, BOARD);
    if (path.startsWith("/api/projects/p1/activity")) return json(res, 200, { entries: [] });
    if (path === "/api/projects/p1/stream") {
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      return res.write("event: ready\ndata: {}\n\n");
    }
    if (path === "/api/runs/r1") return json(res, 200, { run: { id: "r1", status: "running" } });
    if (path === "/skill/board.mjs") {
      res.writeHead(200, { "Content-Type": "text/plain" });
      return res.end("#!/usr/bin/env node\n// fresh\n");
    }
    if (path === "/skill/SKILL.md") {
      res.writeHead(200, { "Content-Type": "text/plain" });
      return res.end("fresh skill");
    }
    if (path === "/api/tasks/t1/attachments")
      return json(res, 200, {
        id: "a1",
        uploadUrl: `${bucket}/bucket/a1?X-Amz-Signature=x`,
        headers: { "Content-Type": JSON.parse(body).mime },
      });
    if (path === "/api/attachments/a1/ready")
      return json(res, 200, { attachment: { id: "a1", name: "shot.png" } });
    json(res, 200, {});
  });
  return { url, seen };
}

function start(url: string, args: string[], env: Record<string, string>, script = BOARD_MJS) {
  const child = spawn(process.execPath, [script, ...args], {
    env: {
      ...process.env,
      USHABTI_HEADERS_FILE: "",
      USHABTI_HEADERS: "",
      USHABTI_URL: url,
      USHABTI_TOKEN: "ush_test",
      ...env,
    },
  });
  children.push(child);
  let output = "";
  child.stdout!.on("data", (chunk) => (output += chunk));
  child.stderr!.on("data", (chunk) => (output += chunk));
  const closed = new Promise<number | null>((done) => child.on("close", done));
  return { child, output: () => output, closed };
}

async function runBoard(url: string, args: string[], env: Record<string, string>, script?: string) {
  const run = start(url, args, env, script);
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

const MODES: [string, () => Record<string, string>][] = [
  ["USHABTI_HEADERS_FILE", () => ({ USHABTI_HEADERS_FILE: headerFile("X-Gate: 1\r\n\n") })],
  ["USHABTI_HEADERS", () => ({ USHABTI_HEADERS: "X-Gate: 1" })],
];

describe.each(MODES)("with %s set", (_name, envOf) => {
  it("me passes the gate", async () => {
    const gate = await gatedBoard();
    const out = await runBoard(gate.url, ["me"], envOf());
    expect(out.output).toContain("Reis on Demo (T)");
    expect(out.code).toBe(0);
  });

  it("update passes the gate", async () => {
    const dir = tempDir();
    const script = path.join(dir, "board.mjs");
    copyFileSync(BOARD_MJS, script);
    writeFileSync(path.join(dir, "SKILL.md"), "old skill");
    const gate = await gatedBoard();
    const out = await runBoard(gate.url, ["update"], envOf(), script);
    expect(out.code).toBe(0);
    expect(readFileSync(path.join(dir, "SKILL.md"), "utf8")).toBe("fresh skill");
  });

  it("the stream passes the gate", async () => {
    const gate = await gatedBoard();
    const watch = start(gate.url, ["watch", "--run", "exit 0"], envOf());
    await until(() => watch.output().includes("listening on Demo (T) as Reis"), 10_000);
    expect(watch.output()).not.toContain("Something in front");
  }, 15_000);

  it("a beat's closing write passes the gate", async () => {
    const gate = await gatedBoard();
    const beat = start(gate.url, ["beat", "T-1", "--every", "15", "--for", "1"], envOf());
    await until(() => beat.output().includes("beating for T-1"), 10_000);
    beat.child.kill("SIGTERM");
    expect(await beat.closed).toBe(0);
    const patch = gate.seen.find((s) => s.method === "PATCH" && s.url === "/api/runs/r1");
    expect(patch?.headers["x-gate"]).toBe("1");
  }, 15_000);
});

describe("an attachment", () => {
  it("goes to a bucket on another port with neither X-Gate nor Authorization", async () => {
    const puts: Seen[] = [];
    const bucket = await serve((req, res) => {
      puts.push({ method: req.method!, url: req.url!, headers: req.headers });
      res.writeHead(200);
      res.end();
    });
    const gate = await gatedBoard({ bucket });
    const file = path.join(tempDir(), "shot.png");
    writeFileSync(file, "PNG");
    const out = await runBoard(gate.url, ["attach", "T-1", file], {
      USHABTI_HEADERS: "X-Gate: 1",
    });
    expect(out.code).toBe(0);
    expect(puts).toHaveLength(1);
    expect(puts[0].method).toBe("PUT");
    expect(puts[0].headers["x-gate"]).toBeUndefined();
    expect(puts[0].headers.authorization).toBeUndefined();
    expect(gate.seen.find((s) => s.url === "/api/attachments/a1/ready")).toBeDefined();
  });
});

describe("a header file that is refused", () => {
  const refused: [string, string, string][] = [
    ["an Authorization line", `X-Gate: 1\nAuthorization: Bearer ${SECRET}\n`, "line 2"],
    ["a # line", `X-Gate: 1\n\n# X-Key: ${SECRET}\n`, "line 3"],
    ["a line with no colon", `${SECRET}\n`, "line 1"],
    ["a name given twice", `X-Gate: 1\nx-gate: ${SECRET}\n`, "line 2"],
    ["a value with a control character", `X-Gate: ${SECRET}\u0001\n`, "line 1"],
    ["an empty value", `X-Gate:   \n`, "line 1"],
  ];
  it.each(refused)("%s exits naming the line and never the value", async (_n, text, line) => {
    const gate = await gatedBoard();
    const file = headerFile(text);
    const out = await runBoard(gate.url, ["me"], { USHABTI_HEADERS_FILE: file });
    expect(out.code).toBe(1);
    expect(out.output).toContain(`${file} ${line}`);
    expect(out.output).not.toContain(SECRET);
    expect(out.output).not.toContain("    at ");
    expect(gate.seen).toEqual([]);
  });

  it("a name that is not a token is not printed", async () => {
    const gate = await gatedBoard();
    const out = await runBoard(gate.url, ["me"], { USHABTI_HEADERS: `X ${SECRET}: 1` });
    expect(out.code).toBe(1);
    expect(out.output.trim()).toBe("USHABTI_HEADERS line 1 does not start with a header name.");
  });
});

describe("headers that cannot be sent", () => {
  it("refuses both variables at once", async () => {
    const gate = await gatedBoard();
    const out = await runBoard(gate.url, ["me"], {
      USHABTI_HEADERS: "X-Gate: 1",
      USHABTI_HEADERS_FILE: headerFile("X-Gate: 1"),
    });
    expect(out.code).toBe(1);
    expect(out.output.trim()).toBe("Set USHABTI_HEADERS_FILE or USHABTI_HEADERS, not both.");
    expect(gate.seen).toEqual([]);
  });

  it("refuses a missing file and names its path", async () => {
    const gate = await gatedBoard();
    const file = path.join(tempDir(), "nowhere.headers");
    const out = await runBoard(gate.url, ["me"], { USHABTI_HEADERS_FILE: file });
    expect(out.code).toBe(1);
    expect(out.output.trim()).toBe(
      `Cannot read the header file ${file} named by USHABTI_HEADERS_FILE (ENOENT). Nothing was sent.`,
    );
    expect(gate.seen).toEqual([]);
  });

  it("refuses plain http to a name that starts like a loopback address", async () => {
    const out = await runBoard("http://127.evil.com", ["me"], {
      USHABTI_HEADERS_FILE: headerFile(`X-Key: ${SECRET}`),
    });
    expect(out.code).toBe(1);
    expect(out.output.trim()).toBe(
      "The headers in USHABTI_HEADERS_FILE go only over https, and http://127.evil.com is plain http. Use https, or a board on this machine.",
    );
  });

  it("refuses plain http to a host that is not this machine", async () => {
    const out = await runBoard("http://board.example.test", ["me"], {
      USHABTI_HEADERS_FILE: headerFile(`X-Key: ${SECRET}`),
    });
    expect(out.code).toBe(1);
    expect(out.output.trim()).toBe(
      "The headers in USHABTI_HEADERS_FILE go only over https, and http://board.example.test is plain http. Use https, or a board on this machine.",
    );
  });
});

describe("the watcher", () => {
  it("reads a changed header file on the next reconnect, and lives through a bad one", async () => {
    // The stream wants the rotated value; the reads before it the old one.
    const gate = await gatedBoard({ gate: (p) => (p.endsWith("/stream") ? "new" : "old") });
    const file = headerFile("X-Gate: old");
    const watch = start(gate.url, ["watch", "--run", "exit 0"], { USHABTI_HEADERS_FILE: file });
    await until(() => watch.output().includes("reconnecting in 1s"), 10_000);
    expect(watch.output()).toContain("It was sent X-Gate: check their values or their expiry.");

    writeFileSync(file, `oops ${SECRET}`);
    await until(() => watch.output().includes(`${file} line 1 has no colon`), 10_000);
    let exited = false;
    void watch.closed.then(() => (exited = true));

    writeFileSync(file, "X-Gate: new");
    await until(() => watch.output().includes("listening on Demo (T) as Reis"), 15_000);
    expect(exited).toBe(false);
    expect(watch.output()).not.toContain(SECRET);
  }, 30_000);
});

describe("the gateway sentence", () => {
  it("says to set USHABTI_HEADERS_FILE when no headers are set", async () => {
    const gate = await gatedBoard();
    const out = await runBoard(gate.url, ["me"], {});
    expect(out.code).toBe(1);
    expect(out.output.trim()).toBe(
      `Something in front of the board at ${gate.url} answered, not the board: 302 to login.example.test. If the board sits behind a gateway, set USHABTI_HEADERS_FILE.`,
    );
  });

  it("names the headers it sent, and never their values", async () => {
    const gate = await gatedBoard({ gate: () => "never" });
    const out = await runBoard(gate.url, ["me"], {
      USHABTI_HEADERS_FILE: headerFile(`X-Gate: ${SECRET}\nX-Key: ${SECRET}\n`),
    });
    expect(out.code).toBe(1);
    expect(out.output.trim()).toBe(
      `Something in front of the board at ${gate.url} answered, not the board: 302 to login.example.test. It was sent X-Gate, X-Key: check their values or their expiry.`,
    );
    expect(out.output).not.toContain(SECRET);
  });
});
