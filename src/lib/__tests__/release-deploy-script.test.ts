import { execFileSync, spawn } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

/**
 * The measurement in `.setmaat/release/deploy.sh`: how long the live board is
 * away while a release swaps it. `gh`, `git` and Docker Hub are stand-ins, and
 * the board is a server of this test.
 */
const DEPLOY_SH = path.resolve(process.cwd(), ".setmaat/release/deploy.sh");
const V = "0.92.0";

let dir = "";
let server: Server | null = null;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "ushabti-deploy-"));
});
afterEach(() => {
  server?.close();
  server?.closeAllConnections();
  server = null;
  rmSync(dir, { recursive: true, force: true });
});

const script = (name: string, body: string) => {
  const file = path.join(dir, "bin", name);
  writeFileSync(file, `#!/bin/sh\n${body}\n`);
  chmodSync(file, 0o755);
};

/** The script with its own PATH line gone, so that the stand-ins are found on a Mac too. */
function setUp({ watch = "/bin/sleep 2", watchCode = 0 } = {}) {
  mkdirSync(path.join(dir, "bin"));
  mkdirSync(path.join(dir, "tmp"));
  mkdirSync(path.join(dir, "infra/.git"), { recursive: true });
  mkdirSync(path.join(dir, "infra/apps/ushabti"), { recursive: true });
  writeFileSync(path.join(dir, "infra/apps/ushabti/versions.env"), "USHABTI_VERSION=0.91.0\n");
  const text = readFileSync(DEPLOY_SH, "utf8");
  const own = text.replace(/^PATH=.*$/m, "");
  expect(own).not.toBe(text);
  writeFileSync(path.join(dir, "deploy.sh"), own);
  const curl = execFileSync("sh", ["-c", "command -v curl"], { encoding: "utf8" }).trim();
  script("curl", `case "$*" in *hub.docker.com*) printf 200 ;; *) exec ${curl} "$@" ;; esac`);
  script("sleep", `exec /bin/sleep 0.1`);
  script("git", `case "$1" in diff) exit 1 ;; rev-parse) echo abcdef1234567890 ;; esac`);
  script(
    "gh",
    `case "$1 $2" in "run list") echo 77 ;; "run watch") ${watch}; exit ${watchCode} ;; esac`,
  );
}

/** A board whose health answers go through `answer`, by the number of the call. */
async function board(answer: (n: number, res: ServerResponse) => void) {
  let calls = 0;
  server = createServer((_req, res) => answer(++calls, res));
  await new Promise<void>((ready) => server!.listen(0, "127.0.0.1", ready));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

const healthy = (res: ServerResponse, version: string) => {
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ ok: true, listening: true, version }));
};
const away = (res: ServerResponse) => {
  res.writeHead(503, { "Content-Type": "text/plain" });
  res.end("no available server");
};

function deploy(url: string | undefined, { kill = false } = {}) {
  return new Promise<{ code: number | null; out: string; err: string; ms: number }>((done) => {
    const started = Date.now();
    const child = spawn("sh", [path.join(dir, "deploy.sh")], {
      env: {
        ...process.env,
        PATH: `${path.join(dir, "bin")}:${process.env.PATH}`,
        TMPDIR: path.join(dir, "tmp"),
        USHABTI_INFRA: path.join(dir, "infra"),
        USHABTI_URL: url,
        SETMAAT_RELEASE_VERSION: V,
      },
    });
    let out = "";
    let err = "";
    child.stdout.on("data", (chunk) => {
      out += chunk;
      if (kill && out.includes("waiting for https://github.com")) child.kill("SIGKILL");
    });
    child.stderr.on("data", (chunk) => (err += chunk));
    child.on("exit", (code) => done({ code, out, err, ms: Date.now() - started }));
  });
}

/** Every command line that runs. Linux has /proc, and an image may have no ps. */
function commandLines() {
  if (process.platform !== "linux")
    return execFileSync("ps", ["-A", "-o", "args="], { encoding: "utf8" }).split("\n");
  return readdirSync("/proc")
    .filter((pid) => /^\d+$/.test(pid))
    .map((pid) => {
      try {
        return readFileSync(`/proc/${pid}/cmdline`, "utf8").replaceAll("\0", " ");
      } catch {
        return ""; // It ended meanwhile.
      }
    });
}

/** What still runs of the deploy: the script's own loop, or a curl of this board. */
const leftBehind = (url: string) =>
  commandLines().filter((line) => line.includes(url) || line.includes(path.join(dir, "deploy.sh")));
const expectClean = (url: string) => {
  expect(leftBehind(url)).toEqual([]);
  expect(readdirSync(path.join(dir, "tmp"))).toEqual([]);
};

const GAP =
  /^deploy\.sh: the board was away for (\d+)s: first failure \d\d:\d\d:\d\d UTC, first 200 from 0\.92\.0 \d\d:\d\d:\d\d UTC$/gm;

describe("deploy.sh measures the gap", () => {
  it("prints the first failure, the first 200 from the new version and the seconds between", async () => {
    setUp({ watch: "/bin/sleep 3" });
    let downAt = 0;
    const url = await board((n, res) => {
      if (n <= 2) return healthy(res, "0.91.0");
      downAt ||= Date.now();
      return Date.now() - downAt < 1_500 ? away(res) : healthy(res, V);
    });
    const result = await deploy(`${url}/`);
    expect(result.err).toBe("");
    expect(result.code).toBe(0);
    expect(result.out).toContain("0.92.0 is deployed");
    const lines = [...result.out.matchAll(GAP)];
    expect(lines, result.out).toHaveLength(1);
    expect(Number(lines[0][1])).toBeGreaterThanOrEqual(1);
    expect(Number(lines[0][1])).toBeLessThanOrEqual(3);
    expectClean(url);
  }, 20_000);

  it("says that no gap was seen when nothing failed", async () => {
    setUp();
    const url = await board((n, res) => healthy(res, n <= 2 ? "0.91.0" : V));
    const result = await deploy(url);
    expect(result.code).toBe(0);
    expect(result.out).toContain("deploy.sh: no gap was seen\n");
    expectClean(url);
  }, 20_000);

  it("does not wait for a board that hangs, and leaves no curl", async () => {
    setUp({ watch: "/bin/sleep 0.5" });
    const url = await board(() => {});
    const result = await deploy(url);
    expect(result.code).toBe(0);
    expect(result.ms).toBeLessThan(2_000);
    expectClean(url);
  }, 20_000);

  it("finds no board, and the deploy still succeeds", async () => {
    setUp();
    const url = await board(() => {});
    server!.close();
    server = null;
    const result = await deploy(url);
    expect(result.code).toBe(0);
    expect(result.out).toContain("so the gap is not known");
    expectClean(url);
  }, 20_000);

  it("keeps the exit code of a deploy that failed, and leaves nothing behind", async () => {
    setUp({ watchCode: 1 });
    const url = await board((_n, res) => healthy(res, "0.91.0"));
    const result = await deploy(url);
    expect(result.code).toBe(1);
    expect(result.err).toContain("the deploy of 0.92.0 failed");
    expect(result.out).toContain("no gap was seen, and no answer from 0.92.0 either");
    expectClean(url);
  }, 20_000);

  it("ends by itself when the deploy is killed", async () => {
    setUp({ watch: "/bin/sleep 1" });
    const url = await board((_n, res) => healthy(res, "0.91.0"));
    await deploy(url, { kill: true });
    await expect.poll(() => leftBehind(url), { timeout: 5_000 }).toEqual([]);
    await expect.poll(() => readdirSync(path.join(dir, "tmp")), { timeout: 5_000 }).toEqual([]);
  }, 20_000);

  it("skips the measurement with no USHABTI_URL, and says so", async () => {
    setUp();
    const result = await deploy(undefined);
    expect(result.code).toBe(0);
    expect(result.out).toContain("USHABTI_URL is not set, so the gap of the board is not measured");
    expect(result.out).not.toContain("no gap was seen");
  }, 20_000);
});
