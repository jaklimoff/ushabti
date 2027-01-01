import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

/**
 * `.setmaat/packages.sh` and its callers, in a temporary checkout. `npm` and
 * `docker` in PATH are stand-ins that write down what they were asked, so no
 * test touches this checkout's node_modules or a container.
 */
const ROOT = process.cwd();
const PACKAGES_SH = path.join(ROOT, ".setmaat/packages.sh");
const KEY = "node_modules/.ushabti-key";
const INSTALL = ["npm ci --no-audit --no-fund", "npm exec --no -- playwright install chromium"];

let dir = "";
let repo = "";
let env = process.env;

const standIn = (name: string, body: string) => {
  const file = path.join(dir, "bin", name);
  writeFileSync(file, `#!/bin/sh\necho "${name} $*" >> "${dir}/calls"\n${body}\n`);
  chmodSync(file, 0o755);
};

const lockfile = (x: string, version = "1.0.0", where = repo) =>
  writeFileSync(
    path.join(where, "package-lock.json"),
    JSON.stringify({
      name: "board",
      version,
      packages: { "": { name: "board", version }, "node_modules/x": { version: x } },
    }),
  );

/** `npm ci` or `npm exec` fails until `mend`. */
const breaks = (command: string) => writeFileSync(path.join(dir, `breaks-${command}`), "");
const mend = (command: string) => rmSync(path.join(dir, `breaks-${command}`));

/** What the stand-ins were asked since the last look. */
const calls = () => {
  const file = path.join(dir, "calls");
  if (!existsSync(file)) return [];
  const lines = readFileSync(file, "utf8").trim().split("\n");
  rmSync(file);
  return lines;
};

const run = (script: string, cwd = repo) => {
  const { status, stdout, stderr } = spawnSync("sh", [script], { cwd, env, encoding: "utf8" });
  return { code: status, out: stdout, err: stderr };
};

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "ushabti-packages-"));
  repo = path.join(dir, "repo");
  mkdirSync(path.join(dir, "bin"));
  mkdirSync(path.join(repo, "scripts"), { recursive: true });
  writeFileSync(path.join(repo, "scripts/standalone-check.sh"), "");
  env = {
    ...process.env,
    PATH: `${path.join(dir, "bin")}:${process.env.PATH}`,
    USHABTI_LOCK_DIR: path.join(dir, "lock"),
    SETMAAT_ROOT: repo,
    SKIP_BUILD: "",
  };
  // Like the real one, `npm ci` empties node_modules before it installs.
  standIn(
    "npm",
    `[ "$1" != ci ] || { rm -rf node_modules; mkdir node_modules; cp package-lock.json node_modules/installed; }
[ ! -e "${dir}/breaks-$1" ] || { echo "npm says why" >&2; exit 7; }`,
  );
  standIn("docker", "");
  lockfile("1.0.0");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe(".setmaat/packages.sh", () => {
  it("installs the packages and Chromium when no install is known", () => {
    mkdirSync(path.join(repo, "node_modules"));
    expect(run(PACKAGES_SH).code).toBe(0);
    expect(calls()).toEqual(INSTALL);
  });

  it("does nothing and prints nothing when the lockfile did not change", () => {
    run(PACKAGES_SH);
    calls();
    expect(run(PACKAGES_SH)).toEqual({ code: 0, out: "", err: "" });
    expect(calls()).toEqual([]);
  });

  it("installs again when the lockfile names another package, and not for a release", () => {
    run(PACKAGES_SH);
    calls();
    lockfile("1.0.0", "1.1.0");
    run(PACKAGES_SH);
    expect(calls()).toEqual([]);
    lockfile("1.0.1", "1.1.0");
    run(PACKAGES_SH);
    expect(calls()).toEqual(INSTALL);
  });

  it.each(["ci", "exec"])("keeps no hash when npm %s fails, so the next run installs", (step) => {
    run(PACKAGES_SH);
    lockfile("1.0.1");
    breaks(step);
    const failed = run(PACKAGES_SH);
    expect(failed.code).toBe(1);
    expect(failed.err).toContain("npm says why");
    expect(failed.err).toContain("packages.sh:");
    expect(existsSync(path.join(repo, KEY))).toBe(false);
    mend(step);
    calls();
    expect(run(PACKAGES_SH).code).toBe(0);
    expect(calls()).toEqual(INSTALL);
  });

  it("stops when the lockfile cannot be read", () => {
    writeFileSync(path.join(repo, "package-lock.json"), "<<<<<<< ours");
    expect(run(PACKAGES_SH).code).not.toBe(0);
    expect(calls()).toEqual([]);
  });
});

describe(".setmaat/e2e.sh", () => {
  const E2E_SH = path.join(ROOT, ".setmaat/e2e.sh");

  it("installs changed packages before the build, and nothing the next time", () => {
    expect(run(E2E_SH).code).toBe(0);
    const first = calls();
    expect(first.slice(0, 2)).toEqual(INSTALL);
    expect(first.filter((call) => call.startsWith("npm ")).slice(2)).toEqual([
      "npm run build",
      "npm run test:e2e -- --workers=4",
    ]);
    expect(run(E2E_SH).code).toBe(0);
    expect(calls().filter((call) => call.startsWith("npm "))[0]).toBe("npm run build");
  });

  it("holds the lock while it installs", () => {
    standIn("npm", `cat "${dir}/lock/e2e.lock/what" >> "${dir}/held"; mkdir -p node_modules`);
    run(E2E_SH);
    expect(readFileSync(path.join(dir, "held"), "utf8")).toMatch(/^e2e\.sh /);
  });

  it("stops before the build and starts no container when the install fails", () => {
    breaks("ci");
    expect(run(E2E_SH).code).not.toBe(0);
    const made = calls();
    expect(made.filter((call) => call.startsWith("npm "))).toEqual([INSTALL[0]]);
    expect(made.filter((call) => call.startsWith("docker run"))).toEqual([]);
    expect(existsSync(path.join(dir, "lock/e2e.lock"))).toBe(false);
    mend("ci");
    expect(run(E2E_SH).code).toBe(0);
    expect(calls().slice(0, 2)).toEqual(INSTALL);
  });
});

describe("the loop's setup of a worktree", () => {
  it("gives a new worktree the packages of its own lockfile", () => {
    const yaml = readFileSync(path.join(ROOT, ".setmaat/project.yaml"), "utf8");
    const setup = yaml.match(/\n {6}setup: (.*)\n/)?.[1] ?? "";
    // `-c`, the APFS clone, is macOS's own; the tests also run on Linux.
    const line = setup.replace("cp -Rc ", "cp -R ");
    expect(line).not.toBe(setup);

    mkdirSync(path.join(repo, ".setmaat"));
    cpSync(PACKAGES_SH, path.join(repo, ".setmaat/packages.sh"));
    run(PACKAGES_SH);
    calls();

    const setUp = (name: string, x: string) => {
      const tree = path.join(dir, name);
      mkdirSync(tree);
      lockfile(x, "1.0.0", tree);
      execFileSync("sh", ["-c", line], { cwd: tree, env, stdio: "pipe" });
      expect(readFileSync(path.join(tree, "node_modules/installed"), "utf8")).toBe(
        readFileSync(path.join(tree, "package-lock.json"), "utf8"),
      );
      return calls();
    };
    expect(setUp("same", "1.0.0")).toEqual([]);
    expect(setUp("bumped", "1.0.1")).toEqual(INSTALL);
  });
});
