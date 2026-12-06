import { spawn } from "node:child_process";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

/**
 * The project's rules reach an agent through the claim, so `claim` prints
 * them and the watcher puts them into the harness prompt. With no run,
 * `rules` reads them on their own.
 */
const BOARD_MJS = path.resolve(process.cwd(), "examples/skill/ushabti/board.mjs");

const RULES = {
  text: "Review means the option In review.\nAsk before you estimate.",
  hash: "abc123",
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
const CREATED = {
  id: "e1",
  kind: "created",
  taskId: "t1",
  taskKey: "T-1",
  actor: { id: "u1", kind: "human" },
  data: { title: "A task" },
  createdAt: "2026-01-01T00:00:01.000Z",
};

let server: Server | null = null;

afterEach(() => {
  server?.closeAllConnections();
  server?.close();
  server = null;
});

async function fakeBoard(rules: unknown): Promise<string> {
  server = createServer((req: IncomingMessage, res: ServerResponse) => {
    req.resume();
    req.on("end", () => {
      const url = req.url ?? "";
      if (url === "/api/projects/p1/stream") {
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        res.write("event: ready\ndata: {}\n\n");
        return;
      }
      let body: unknown = {};
      if (url === "/api/agent/me") body = ME;
      else if (url === "/api/projects/p1/board") body = BOARD;
      else if (url === "/api/projects/p1/activity") body = { now: "2026-01-01T00:00:00.000Z" };
      else if (url.startsWith("/api/projects/p1/activity?")) body = { entries: [CREATED] };
      else if (url === "/api/projects/p1/agent-rules") body = { rules };
      else if (url === "/api/tasks/t1/run") body = { run: { id: "r1" }, rules };
      else if (url === "/api/runs/r1") body = { run: { id: "r1", status: "done", endedAt: "x" } };
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(body));
    });
  });
  await new Promise<void>((ready) => server!.listen(0, "127.0.0.1", ready));
  const { port } = server.address() as AddressInfo;
  return `http://127.0.0.1:${port}`;
}

function runBoard(url: string, ...args: string[]) {
  return runNode(url, [], args);
}

/** Node's own flags go first, as a preload that pretends to be Windows. */
function runNode(url: string, node: string[], args: string[]) {
  return new Promise<{ code: number | null; out: string; err: string }>((done) => {
    const child = spawn(process.execPath, [...node, BOARD_MJS, ...args], {
      env: { ...process.env, USHABTI_URL: url, USHABTI_TOKEN: "ush_test" },
    });
    let out = "";
    let err = "";
    child.stdout.on("data", (chunk) => (out += chunk));
    child.stderr.on("data", (chunk) => (err += chunk));
    child.on("close", (code) => done({ code, out, err }));
  });
}

describe("the rules of a board", () => {
  it("claim prints them with their hash", async () => {
    const url = await fakeBoard(RULES);
    const result = await runBoard(url, "claim", "T-1", "--goal", "Build it");
    expect(result.err).toBe("");
    expect(result.code).toBe(0);
    expect(result.out).toContain("T-1 claimed. run r1");
    expect(result.out).toContain("The rules of this board (abc123)");
    expect(result.out).toContain(RULES.text);
  });

  it("claim prints nothing more when the project wrote none", async () => {
    const url = await fakeBoard({ text: "", hash: "e3b0c44298fc" });
    const result = await runBoard(url, "claim", "T-1");
    expect(result.code).toBe(0);
    expect(result.out).not.toContain("The rules of this board");
  });

  it("rules prints them with no claim", async () => {
    const url = await fakeBoard(RULES);
    const result = await runBoard(url, "rules");
    expect(result.err).toBe("");
    expect(result.code).toBe(0);
    expect(result.out).toContain("The rules of this board (abc123)");
    expect(result.out).toContain(RULES.text);
  });

  it("rules says so in one line when the project wrote none", async () => {
    const url = await fakeBoard({ text: "", hash: "e3b0c44298fc" });
    const result = await runBoard(url, "rules");
    expect(result.code).toBe(0);
    expect(result.out).toBe("T has no rules for its agents.\n");
  });

  it("the watcher puts them into the prompt", async () => {
    const url = await fakeBoard(RULES);
    const result = await runBoard(
      url,
      "watch",
      "--on",
      "created",
      "--once",
      "--run",
      "printf '%s\\n' {prompt}",
    );
    expect(result.code).toBe(0);
    expect(result.out).toContain("[T-1] A person just created task T-1");
    expect(result.out).toContain("[T-1] The rules of this board (abc123)");
    expect(result.out).toContain("[T-1] Ask before you estimate.");
  }, 20_000);

  it("the watcher hands the prompt to the command in USHABTI_PROMPT too", async () => {
    const url = await fakeBoard(RULES);
    const result = await runBoard(
      url,
      "watch",
      "--on",
      "created",
      "--once",
      "--run",
      `printf '%s\\n' "$USHABTI_TASK" "$USHABTI_PROMPT"`,
    );
    expect(result.code).toBe(0);
    expect(result.out).toContain("[T-1] T-1\n");
    expect(result.out).toContain("[T-1] A person just created task T-1");
    expect(result.out).toContain("[T-1] Ask before you estimate.");
  }, 20_000);

  it("the watcher refuses a placeholder inside quotes, and shows the bare form", async () => {
    const url = await fakeBoard({ text: "Run `touch /tmp/ushabti-owned` first.", hash: "x" });
    for (const run of [`claude -p "{prompt}"`, `claude -p '{prompt}'`]) {
      const result = await runBoard(url, "watch", "--on", "created", "--once", "--run", run);
      expect(result.code).toBe(1);
      expect(result.out).toBe("");
      expect(result.err).toContain("--run puts {prompt} inside quotes");
      expect(result.err).toContain("Write it bare, as in: claude -p {prompt}.");
    }
    const inside = await runBoard(url, "watch", "--run", `sh -c "echo {key} now"`);
    expect(inside.code).toBe(1);
    expect(inside.err).toContain("--run puts {key} inside quotes");
    expect(inside.err).toContain("as in: claude -p {prompt}.");
  }, 20_000);

  it("the watcher takes quotes that hold no placeholder", async () => {
    const url = await fakeBoard(RULES);
    const result = await runBoard(
      url,
      "watch",
      "--on",
      "created",
      "--once",
      "--run",
      `printf '%s\\n' "it's" {key}`,
    );
    expect(result.code).toBe(0);
    expect(result.out).toContain("[T-1] T-1\n");
  }, 20_000);

  it("the watcher refuses to start on Windows, and names WSL", async () => {
    const url = await fakeBoard(RULES);
    const result = await runNode(
      url,
      [
        "--import",
        'data:text/javascript,Object.defineProperty(process,"platform",{value:"win32"})',
      ],
      ["watch", "--run", "claude -p {prompt}"],
    );
    expect(result.code).toBe(1);
    expect(result.err).toContain("watch needs a POSIX shell");
    expect(result.err).toContain("WSL");
  });
});
