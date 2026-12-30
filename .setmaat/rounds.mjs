// What the loop's check (.setmaat/check.sh) needs to know about the specs'
// harness and about the round before. Plain Node, no packages.
//
//   node .setmaat/rounds.mjs harness [<ref>]   a hash of the harness at <ref>, or as it is now
//   node .setmaat/rounds.mjs failed <json>     the spec files that failed, from Playwright's JSON report
//   node .setmaat/rounds.mjs flaky <json>      a line for each test that failed and then passed
//   node .setmaat/rounds.mjs get <state> <key> a field of the round before
//   node .setmaat/rounds.mjs put <state> <key>=<value>...
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const FILES = ["e2e/helpers.ts", "playwright.config.ts"];
const DIRS = ["src/test/fixtures"];

/**
 * The config with `webServer.env` taken out. The server's environment is read
 * by the server and by the specs that ask for it, and a task that changes it
 * changes those specs too, so the smoke tests and the task's own specs prove
 * it. Everything else in the config (the workers, the projects, the timeouts,
 * a line above that hands a value to the workers) still counts as the harness.
 * If the block cannot be found, the whole file counts.
 */
function withoutServerEnv(config) {
  const server = config.indexOf("webServer: {");
  if (server < 0) return config;
  const env = config.indexOf("env: {", server);
  if (env < 0) return config;
  let depth = 0;
  for (let i = config.indexOf("{", env); i < config.length; i++) {
    if (config[i] === "{") depth += 1;
    else if (config[i] === "}" && --depth === 0) return config.slice(0, env) + config.slice(i + 1);
  }
  return config;
}

function git(args) {
  return execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 << 20 });
}

function filesNow() {
  const out = [];
  for (const dir of DIRS) {
    const walk = (d) => {
      if (!existsSync(d)) return;
      for (const e of readdirSync(d, { withFileTypes: true })) {
        const p = join(d, e.name);
        if (e.isDirectory()) walk(p);
        else out.push(p);
      }
    };
    walk(dir);
  }
  return [...FILES.filter((f) => existsSync(f)), ...out].sort();
}

function filesAt(ref) {
  return git(["ls-tree", "-r", "--name-only", ref, "--", ...FILES, ...DIRS])
    .split("\n")
    .filter(Boolean)
    .sort();
}

function harness(ref) {
  const hash = createHash("sha256");
  for (const file of ref ? filesAt(ref) : filesNow()) {
    let text = ref ? git(["show", `${ref}:${file}`]) : readFileSync(file, "utf8");
    if (file === "playwright.config.ts") text = withoutServerEnv(text);
    hash.update(`${file}\0${text}\0`);
  }
  return hash.digest("hex").slice(0, 16);
}

/** The files of the specs with a test that failed every try. A flaky one passed. */
function failed(report) {
  const files = new Set();
  const walk = (suite, file) => {
    const here = suite.file ?? file;
    for (const spec of suite.specs ?? []) if (spec.ok === false) files.add(spec.file ?? here);
    for (const inner of suite.suites ?? []) walk(inner, here);
  };
  for (const suite of report.suites ?? []) walk(suite, suite.file);
  return [...files].filter(Boolean).sort();
}

/** The first line with words, without the colours Playwright writes in it. */
function firstLine(text) {
  const plain = text.replace(/\u001b\[[0-9;]*m/g, "");
  return plain.split("\n").find((line) => line.trim()) ?? "";
}

/** The tests that passed only on a later try: the file, the title and the first error. */
function flaky(report) {
  const lines = [];
  const walk = (suite, file, titles) => {
    const here = suite.file ?? file;
    for (const spec of suite.specs ?? []) {
      for (const test of spec.tests ?? []) {
        if (test.status !== "flaky") continue;
        const errors = (test.results ?? []).flatMap((r) => r.errors ?? (r.error ? [r.error] : []));
        const said = firstLine(errors[0]?.message ?? errors[0]?.value ?? "") || "no error given";
        lines.push(`${spec.file ?? here} › ${[...titles, spec.title].join(" › ")}: ${said.trim()}`);
      }
    }
    for (const inner of suite.suites ?? []) walk(inner, here, [...titles, inner.title]);
  };
  /* The outermost suite is the file, and its title is the file's name. */
  for (const suite of report.suites ?? []) walk(suite, suite.file, []);
  return lines;
}

function readState(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return {};
  }
}

const [command, ...rest] = process.argv.slice(2);
if (command === "harness") {
  process.stdout.write(`${harness(rest[0])}\n`);
} else if (command === "failed") {
  try {
    process.stdout.write(failed(JSON.parse(readFileSync(rest[0], "utf8"))).join(" "));
  } catch {
    process.exit(1);
  }
} else if (command === "flaky") {
  try {
    for (const line of flaky(JSON.parse(readFileSync(rest[0], "utf8"))))
      process.stdout.write(`${line}\n`);
  } catch {
    process.exit(1);
  }
} else if (command === "get") {
  const value = readState(rest[0])[rest[1]];
  if (value !== undefined)
    process.stdout.write(`${Array.isArray(value) ? value.join("\n") : value}\n`);
} else if (command === "put") {
  const [path, ...pairs] = rest;
  const state = readState(path);
  for (const pair of pairs) {
    const at = pair.indexOf("=");
    const key = pair.slice(0, at);
    const value = pair.slice(at + 1);
    state[key] = key === "failed" ? value.split(/\s+/).filter(Boolean) : value;
  }
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(state, null, 2)}\n`);
} else {
  console.error(`rounds.mjs: no command ${command}`);
  process.exit(2);
}
