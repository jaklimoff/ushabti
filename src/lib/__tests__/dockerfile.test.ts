import { spawn } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

/*
 * `sh` as PID 1 ignores SIGTERM unless it traps it, so a deploy waited out its
 * grace period and killed the server. The shell runs the migration, stops it
 * when it is told to, and then becomes node.
 *
 * The image's own command runs here, with a `node` that writes down what it
 * was asked. A shell that is not PID 1 would die of the signal with no trap,
 * so the tests ask for an exit with a code: only a trap gives one, and a trap
 * is what PID 1 needs.
 */

const file = readFileSync(path.join(process.cwd(), "Dockerfile"), "utf8");
const cmd = file.split("\n").filter((line) => line.startsWith("CMD "));
const command = JSON.parse(cmd[0].slice("CMD ".length)) as string[];

let dir = "";
const read = (name: string) =>
  existsSync(path.join(dir, name)) ? readFileSync(path.join(dir, name), "utf8").trim() : "";

/** Starts the image's command, with `migrate` as what the migration does. */
function start(migrate: string) {
  const node = path.join(dir, "node");
  writeFileSync(
    node,
    `#!/bin/sh
case "$1" in
  scripts/migrate.mjs) echo $$ > "${dir}/migrating"; ${migrate} ;;
  server.js) echo $$ > "${dir}/serving" ;;
esac
`,
  );
  chmodSync(node, 0o755);
  const child = spawn(command[0], command.slice(1), {
    cwd: dir,
    env: { ...process.env, PATH: `${dir}:${process.env.PATH}` },
    stdio: "ignore",
  });
  const ended = new Promise<{ code: number | null; signal: string | null }>((done) =>
    child.on("exit", (code, signal) => done({ code, signal })),
  );
  return { child, ended };
}

/**
 * Whether the process still runs. One that ended is still answered for until
 * its parent collects it, and process 1 of a CI container never does, so Linux
 * is asked for its state too. A Mac has no `/proc`, and its launchd collects.
 */
function running(pid: number) {
  try {
    process.kill(pid, 0);
  } catch {
    return false;
  }
  const stat = `/proc/${pid}/stat`;
  if (!existsSync(stat)) return true;
  // The state follows the name, which stands in brackets and may hold any character.
  return !/^.*\) [ZX] /s.test(readFileSync(stat, "utf8"));
}

describe("the image", () => {
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "ushabti-image-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("has one command, run by a shell", () => {
    expect(cmd).toHaveLength(1);
    expect(command.slice(0, 2)).toEqual(["sh", "-c"]);
  });

  it("runs node as PID 1, after the migration", async () => {
    const { child, ended } = start("exit 0");
    expect(await ended).toEqual({ code: 0, signal: null });
    expect(read("migrating")).not.toBe("");
    expect(read("serving")).toBe(String(child.pid));
  });

  it("starts no server when the migration fails", async () => {
    const { ended } = start("exit 1");
    expect(await ended).toEqual({ code: 1, signal: null });
    expect(read("serving")).toBe("");
  });

  it("stops within 5 seconds of a SIGTERM during the migration", async () => {
    const { child, ended } = start("exec sleep 30");
    await expect.poll(() => read("migrating")).not.toBe("");
    const migration = Number(read("migrating"));
    const sent = Date.now();
    child.kill("SIGTERM");
    expect(await ended).toEqual({ code: 143, signal: null });
    expect(Date.now() - sent).toBeLessThan(5_000);
    await expect.poll(() => running(migration)).toBe(false);
    expect(read("serving")).toBe("");
  });
});
