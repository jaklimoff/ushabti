import { execFile } from "node:child_process";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

/** `examples/agent.mjs` against a board that records every call it gets. */
let server: Server | null = null;

afterEach(() => {
  server?.close();
  server = null;
});

async function fakeBoard(options: { id: string; name: string }[]) {
  const calls: string[] = [];
  server = createServer((req, res) => {
    req.resume();
    req.on("end", () => {
      calls.push(`${req.method} ${req.url}`);
      let body: unknown = {};
      if (req.url === "/api/agent/me") {
        body = { agent: { name: "Sample" }, project: { id: "p1", name: "Demo", key: "USH" } };
      } else if (req.url === "/api/projects/p1/board") {
        body = {
          properties: [{ id: "p-status", name: "Status", type: "select", options }],
          tasks: [{ id: "t1", key: "USH-1", title: "One" }],
          runs: [],
        };
      } else {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "not in this fake" }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(body));
    });
  });
  await new Promise<void>((ready) => server!.listen(0, "127.0.0.1", ready));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}`, calls };
}

function runAgent(url: string) {
  return new Promise<{ code: number | null; output: string }>((done) => {
    const child = execFile(
      process.execPath,
      [path.resolve(process.cwd(), "examples/agent.mjs")],
      { env: { ...process.env, USHABTI_URL: url, USHABTI_TOKEN: "ush_test" } },
      (_err, stdout, stderr) => done({ code: child.exitCode, output: stdout + stderr }),
    );
  });
}

describe("The sample agent", { timeout: 30_000 }, () => {
  it("claims nothing on a board whose Status has one option, and says why", async () => {
    const { url, calls } = await fakeBoard([{ id: "o-todo", name: "To do" }]);
    const result = await runAgent(url);
    expect(result.code).toBe(1);
    expect(result.output).toContain("Status has no option to move a task to.");
    expect(calls.every((call) => call.startsWith("GET "))).toBe(true);
    expect(calls).not.toContain("POST /api/tasks/t1/run");
  });
});
