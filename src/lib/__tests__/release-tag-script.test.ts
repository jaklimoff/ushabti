import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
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
 * `.setmaat/release/tag.sh` in a temporary repo whose `origin` is a bare repo
 * beside it. A merge on GitHub is a push from a second clone. `git` in PATH is
 * a stand-in that runs the real one, and can do something around the push.
 */
const TAG_SH = path.resolve(process.cwd(), ".setmaat/release/tag.sh");
const PACKAGES_SH = path.resolve(process.cwd(), ".setmaat/packages.sh");
const V = "0.2.0";
const FILES = ["CHANGELOG.md", "package.json", "package-lock.json"];

let dir = "";
let repo = "";
let github = "";
let env = process.env;

/** npm and git hand their own folder to a script they start: this checkout. */
const outside = () =>
  Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !/^(npm_|git_|init_cwd$)/i.test(name)),
  );

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, env, encoding: "utf8", stdio: "pipe" }).trim();

const standIn = (name: string, body: string) => {
  const file = path.join(dir, "bin", name);
  writeFileSync(file, `#!/bin/sh\n${body}\n`);
  chmodSync(file, 0o755);
};

const real = (name: string) =>
  execFileSync("sh", ["-c", `command -v ${name}`], { encoding: "utf8" }).trim();

/** What the stand-in does in place of `git push`; `$REAL` is the real git. */
const onPush = (body: string) =>
  standIn("git", `REAL=${real("git")}\nif [ "$1" = push ]; then\n${body}\nfi\nexec $REAL "$@"`);

const commit = (cwd: string, file: string, text: string, message: string) => {
  writeFileSync(path.join(cwd, file), text);
  git(cwd, "add", file);
  git(cwd, "commit", "-q", "-m", message);
};

const lock = (extra = {}) =>
  JSON.stringify(
    {
      name: "board",
      version: "0.1.0",
      lockfileVersion: 3,
      requires: true,
      packages: { "": { name: "board", version: "0.1.0" }, ...extra },
    },
    null,
    2,
  ) + "\n";

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "ushabti-tag-"));
  repo = path.join(dir, "repo");
  github = path.join(dir, "github");
  mkdirSync(path.join(dir, "bin"));
  env = {
    ...outside(),
    NODE_ENV: "test",
    PATH: `${path.join(dir, "bin")}:${process.env.PATH}`,
    HOME: dir,
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "Test",
    GIT_AUTHOR_EMAIL: "test@example.com",
    GIT_COMMITTER_NAME: "Test",
    GIT_COMMITTER_EMAIL: "test@example.com",
    SETMAAT_RELEASE_VERSION: V,
  };
  standIn("sleep", "exit 0");
  standIn(
    "npm",
    `case "$1" in
  ci) echo ci >> ${dir}/npm-ci; mkdir -p node_modules; [ ! -e ${dir}/npm-breaks ] ;;
  exec) ;;
  *) exec ${real("npm")} "$@" ;;
esac`,
  );

  git(dir, "init", "-q", "--bare", "-b", "main", "origin.git");
  git(dir, "clone", "-q", "origin.git", "repo");
  git(repo, "checkout", "-q", "-B", "main");
  writeFileSync(path.join(repo, "CHANGELOG.md"), "# Changelog\n\n## Unreleased\n\n- A thing.\n");
  writeFileSync(
    path.join(repo, "package.json"),
    '{\n  "name": "board",\n  "version": "0.1.0"\n}\n',
  );
  writeFileSync(path.join(repo, "package-lock.json"), lock());
  writeFileSync(path.join(repo, "code.txt"), "one\n");
  git(repo, "add", ".");
  git(repo, "commit", "-q", "-m", "First");
  git(repo, "push", "-q", "origin", "main");
  git(dir, "clone", "-q", "origin.git", "github");
  // The packages of the first lockfile are installed already.
  writeFileSync(path.join(repo, ".git/info/exclude"), "node_modules\n");
  execFileSync("sh", [PACKAGES_SH], { cwd: repo, env, stdio: "pipe" });
  rmSync(path.join(dir, "npm-ci"));
  // The loop's work: a commit that is only on this machine.
  commit(repo, "task.txt", "a task\n", "A task of the loop");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** A merge on GitHub. */
const mergeOnGitHub = (file: string, text: string, message: string) => {
  commit(github, file, text, message);
  git(github, "push", "-q", "origin", "main");
};

const release = () => {
  const { status, stdout, stderr } = spawnSync("sh", [TAG_SH], {
    cwd: repo,
    env,
    encoding: "utf8",
  });
  return { code: status, out: stdout, err: stderr };
};

const subjects = (where: string, ref = "main") =>
  git(where, "log", "--reverse", "--format=%s", ref).split("\n");
const tags = (where: string) => git(where, "tag", "--list");
const origin = () => path.join(dir, "origin.git");
const files = () => FILES.map((name) => readFileSync(path.join(repo, name), "utf8"));
const clean = () => expect(git(repo, "status", "--porcelain")).toBe("");

describe("tag.sh", { timeout: 30_000 }, () => {
  it("tags and pushes the release when origin did not move", () => {
    const result = release();
    expect(result.err).toBe("");
    expect(result.code).toBe(0);
    expect(subjects(origin())).toEqual(["First", "A task of the loop", `Release ${V}`]);
    expect(git(origin(), "rev-parse", `v${V}^{commit}`)).toBe(git(repo, "rev-parse", "main"));
    expect(git(origin(), "cat-file", "-t", `v${V}`)).toBe("tag");
    const [changelog, pkg, lockfile] = files();
    expect(changelog).toMatch(
      /^# Changelog\n\n## Unreleased\n\n## 0\.2\.0 — \d{4}-\d\d-\d\d\n\n- A thing\.\n$/,
    );
    expect(JSON.parse(pkg).version).toBe(V);
    expect(JSON.parse(lockfile).version).toBe(V);
    clean();
  });

  it("rebases and stops when origin moved before the tag, and the next press ships both", () => {
    mergeOnGitHub("code.txt", "two\n", "Bump a package");
    const result = release();
    expect(result.code).toBe(1);
    expect(result.err).toContain("Bump a package");
    expect(result.err).toContain("Press Release again");
    expect(subjects(repo)).toEqual(["First", "Bump a package", "A task of the loop"]);
    expect(tags(repo)).toBe("");
    expect(tags(origin())).toBe("");
    expect(subjects(origin())).toEqual(["First", "Bump a package"]);
    expect(existsSync(path.join(dir, "npm-ci"))).toBe(false);
    clean();

    expect(release().code).toBe(0);
    expect(subjects(origin()).at(-1)).toBe(`Release ${V}`);
  });

  it("moves no other branch in the rebase, whatever the git config says", () => {
    git(repo, "config", "rebase.updateRefs", "true");
    git(repo, "branch", "task");
    const task = git(repo, "rev-parse", "task");
    commit(repo, "more.txt", "more\n", "Another task");
    mergeOnGitHub("code.txt", "two\n", "Bump a package");
    expect(release().code).toBe(1);
    expect(git(repo, "rev-parse", "task")).toBe(task);
  });

  it("runs npm ci when the rebase brings another package-lock.json", () => {
    mergeOnGitHub("package-lock.json", lock({ "node_modules/x": { version: "1.0.0" } }), "Bump x");
    expect(release().code).toBe(1);
    expect(readFileSync(path.join(dir, "npm-ci"), "utf8")).toBe("ci\n");
  });

  it("says so when that npm ci fails, and asks for another press", () => {
    mergeOnGitHub("package-lock.json", lock({ "node_modules/x": { version: "1.0.0" } }), "Bump x");
    writeFileSync(path.join(dir, "npm-breaks"), "");
    const result = release();
    expect(result.code).toBe(1);
    expect(result.err).toContain("npm ci failed");
    expect(result.err).toContain("The packages are not installed");
    expect(result.err).not.toContain("it tests the new commits");
  });

  it("leaves main as it was when the rebase conflicts, and names the command", () => {
    commit(repo, "code.txt", "ours\n", "Ours");
    const before = git(repo, "rev-parse", "main");
    mergeOnGitHub("code.txt", "theirs\n", "Theirs");
    const result = release();
    expect(result.code).toBe(1);
    expect(result.err).toContain("git rebase origin/main");
    expect(result.err).toContain("stays as it was");
    expect(git(repo, "rev-parse", "main")).toBe(before);
    expect(git(repo, "symbolic-ref", "--short", "HEAD")).toBe("main");
    expect(tags(repo)).toBe("");
    clean();
  });

  it("takes its commit and tag back when origin moved just before the push, then rebases", () => {
    const before = files();
    commit(github, "code.txt", "two\n", "Bump a package");
    onPush(`$REAL -C ${github} push -q origin main`);
    const result = release();
    expect(result.code).toBe(1);
    expect(result.err).toContain("taken back");
    expect(result.err).toContain("Press Release again");
    expect(subjects(repo)).toEqual(["First", "Bump a package", "A task of the loop"]);
    expect(tags(repo)).toBe("");
    expect(tags(origin())).toBe("");
    expect(files()).toEqual(before);
    clean();
  });

  it("takes its commit and tag back when origin refuses the push, and says why", () => {
    const before = files();
    const head = git(repo, "rev-parse", "main");
    const hook = path.join(origin(), "hooks/pre-receive");
    mkdirSync(path.dirname(hook), { recursive: true });
    writeFileSync(hook, "#!/bin/sh\necho 'main is protected' >&2\nexit 1\n");
    chmodSync(hook, 0o755);
    const result = release();
    expect(result.code).toBe(1);
    expect(result.err).toContain("main is protected");
    expect(result.err).toContain("did not move");
    expect(git(repo, "rev-parse", "main")).toBe(head);
    expect(tags(repo)).toBe("");
    expect(files()).toEqual(before);
    clean();
  });

  it("takes nothing back when the push was not answered but the tag is on origin", () => {
    onPush(`$REAL "$@"; echo 'Connection reset' >&2; exit 128`);
    const result = release();
    expect(result.code).toBe(0);
    expect(result.err).toContain("Nothing was taken back");
    expect(tags(repo)).toBe(`v${V}`);
    expect(subjects(repo).at(-1)).toBe(`Release ${V}`);
    expect(git(origin(), "rev-parse", "main")).toBe(git(repo, "rev-parse", "main"));
  });

  it("takes its commit and tag back when origin is gone, and says what is not known", () => {
    const before = files();
    onPush(`mv ${origin()} ${origin()}.away`);
    const result = release();
    expect(result.code).toBe(1);
    expect(result.err).toContain("not known");
    expect(tags(repo)).toBe("");
    expect(files()).toEqual(before);
    clean();
  });

  it("puts the files back when a step before the push fails", () => {
    const before = files();
    const head = git(repo, "rev-parse", "main");
    const hook = path.join(repo, ".git/hooks/pre-commit");
    mkdirSync(path.dirname(hook), { recursive: true });
    writeFileSync(hook, "#!/bin/sh\nexit 1\n");
    chmodSync(hook, 0o755);
    const result = release();
    expect(result.code).toBe(1);
    expect(result.err).toContain("taken back");
    expect(git(repo, "rev-parse", "main")).toBe(head);
    expect(files()).toEqual(before);
    clean();
  });

  it.each(["here", "on origin"])("stops before any change when the tag is %s already", (where) => {
    git(repo, "tag", `v${V}`, "HEAD~1");
    if (where === "on origin") {
      git(repo, "push", "-q", "origin", `v${V}`);
      git(repo, "tag", "-d", `v${V}`);
    }
    mergeOnGitHub("code.txt", "two\n", "Bump a package");
    const head = git(repo, "rev-parse", "main");
    const before = tags(repo);
    const result = release();
    expect(result.code).toBe(1);
    expect(result.err).toContain("already. Nothing was done.");
    expect(git(repo, "rev-parse", "main")).toBe(head);
    expect(tags(repo)).toBe(before);
    clean();
  });
});
