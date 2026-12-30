import { execFileSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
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
 * `.setmaat/check.sh`, the loop's check of one task (USH-622). What a round
 * runs is decided in a copy of the check in a git repository of its own, with
 * `--plan`, which prints the commands and runs none of them.
 */
const ROOT = process.cwd();

let repo = "";
let state = "";

function git(...args: string[]) {
  return execFileSync("git", args, { cwd: repo, encoding: "utf8" });
}

function write(file: string, text: string) {
  mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
  writeFileSync(path.join(repo, file), text);
}

function edit(file: string, from: string, to: string) {
  const text = readFileSync(path.join(repo, file), "utf8");
  expect(text).toContain(from);
  write(file, text.replace(from, to));
}

function plan(): { e2e: string; unit: string; said: string } {
  const said = execFileSync("sh", [".setmaat/check.sh", "--plan"], {
    cwd: repo,
    encoding: "utf8",
    env: { ...process.env, USHABTI_CHECK_STATE: state },
  });
  const line = (start: string) => said.split("\n").find((l) => l.startsWith(start)) ?? "";
  return {
    e2e: line("plan: sh .setmaat/e2e.sh"),
    unit: line("plan: sh .setmaat/release/unit.sh"),
    said,
  };
}

/** What check.sh writes after a round whose Playwright run ended. */
function endRound(failed: string[]) {
  const file = path.join(state, "setmaat_ush-1.json");
  const harness = execFileSync("node", [".setmaat/rounds.mjs", "harness"], {
    cwd: repo,
    encoding: "utf8",
  }).trim();
  execFileSync("node", [
    path.join(repo, ".setmaat/rounds.mjs"),
    "put",
    file,
    `harness=${harness}`,
    `failed=${failed.join(" ")}`,
  ]);
}

beforeEach(() => {
  repo = mkdtempSync(path.join(tmpdir(), "ush-check-"));
  state = path.join(repo, ".state");
  for (const file of [".setmaat/check.sh", ".setmaat/rounds.mjs", "playwright.config.ts"]) {
    mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
    cpSync(path.join(ROOT, file), path.join(repo, file));
  }
  write(".gitignore", ".state\nnode_modules\n");
  /* Vitest stands in: it names the tests in .state/reached, as `vitest list`
     names a file under its project, and keeps what it was asked. */
  write(
    "node_modules/.bin/vitest",
    '#!/bin/sh\necho "$*" > .state/asked\nsed "s/^/[node] /" .state/reached 2>/dev/null || true\n',
  );
  chmodSync(path.join(repo, "node_modules/.bin/vitest"), 0o755);
  mkdirSync(state, { recursive: true });
  write("e2e/helpers.ts", "export const helper = 1;\n");
  write("e2e/board.spec.ts", "// a spec\n");
  write("e2e/card-drawing.spec.ts", "// a spec\n");
  write("src/test/fixtures/one.txt", "one\n");
  write("src/test/setup.ts", "// setup\n");
  write("src/lib/thing.ts", "export const thing = 1;\n");
  write("src/lib/thing.test.ts", "// imports thing\n");
  write("src/components/board/board.module.css", ".card {}\n");
  write(
    "src/lib/__tests__/float-tokens.test.ts",
    'const css = read("components/board/board.module.css");\n',
  );
  write("src/components/inbox/Inbox.tsx", "export const Inbox = 1;\n");
  write(
    "src/components/inbox/off-board.test.ts",
    'readFileSync(join(__dirname, "Inbox.tsx"), "utf8");\n',
  );
  write("vitest.config.ts", "export default {};\n");
  write("package.json", "{}\n");
  write("package-lock.json", "{}\n");
  git("init", "-q", "-b", "main");
  git("-c", "user.email=t@example.com", "-c", "user.name=T", "add", ".");
  git("-c", "user.email=t@example.com", "-c", "user.name=T", "commit", "-qm", "main");
  git("checkout", "-qb", "setmaat/ush-1");
});

afterEach(() => {
  rmSync(repo, { recursive: true, force: true });
});

describe(".setmaat/check.sh, the end to end half", () => {
  it("runs the smoke tests when a task changed nothing of the specs", () => {
    edit("src/lib/thing.ts", "1", "2");
    expect(plan().e2e).toBe("plan: sh .setmaat/e2e.sh --grep @smoke");
  });

  it("runs the smoke tests and a changed spec, not every spec, for a line in the server's environment", () => {
    edit(
      "playwright.config.ts",
      'USHABTI_WEBHOOK_PRIVATE: "1",',
      'USHABTI_WEBHOOK_PRIVATE: "1",\n      USHABTI_NEW_THING: "1",',
    );
    edit("e2e/card-drawing.spec.ts", "a spec", "a spec, changed");
    expect(plan().e2e).toBe("plan: sh .setmaat/e2e.sh --grep @smoke|card-drawing\\.spec\\.ts");
  });

  it("runs every spec for any other change to playwright.config.ts", () => {
    edit("playwright.config.ts", "workers: 4,", "workers: 3,");
    expect(plan().e2e).toBe("plan: sh .setmaat/e2e.sh");
  });

  it("runs every spec when e2e/helpers.ts changed", () => {
    edit("e2e/helpers.ts", "1", "2");
    expect(plan().e2e).toBe("plan: sh .setmaat/e2e.sh");
  });

  it("runs every spec when a fixture changed, or a new one came", () => {
    write("src/test/fixtures/two.txt", "two\n");
    expect(plan().e2e).toBe("plan: sh .setmaat/e2e.sh");
  });

  it("runs, in a later round with the same harness, the smoke tests, the task's specs and what failed", () => {
    edit("e2e/helpers.ts", "1", "2");
    edit("e2e/card-drawing.spec.ts", "a spec", "a spec, changed");
    expect(plan().e2e).toBe("plan: sh .setmaat/e2e.sh");
    endRound(["board.spec.ts"]);

    const second = plan();
    expect(second.said).toContain("a later round");
    expect(second.e2e).toBe(
      "plan: sh .setmaat/e2e.sh --grep @smoke|board\\.spec\\.ts|card-drawing\\.spec\\.ts",
    );
  });

  it("runs every spec again in a later round that changed the harness again", () => {
    edit("e2e/helpers.ts", "1", "2");
    endRound([]);
    expect(plan().e2e).toBe("plan: sh .setmaat/e2e.sh --grep @smoke");
    edit("e2e/helpers.ts", "2", "3");
    expect(plan().e2e).toBe("plan: sh .setmaat/e2e.sh");
  });
});

describe(".setmaat/check.sh, the unit tests", () => {
  const UNIT = "plan: sh .setmaat/release/unit.sh";

  it("runs the tests the change reaches, against the merge base with main, in CI's image", () => {
    edit("src/lib/thing.ts", "1", "2");
    writeFileSync(path.join(state, "reached"), "src/lib/thing.test.ts\n");
    const base = git("merge-base", "main", "HEAD").trim();
    const round = plan();
    expect(round.unit).toBe(`${UNIT} src/lib/thing.test.ts`);
    expect(round.said).toContain("check: 1 unit test files:\n  src/lib/thing.test.ts\n");
    expect(readFileSync(path.join(state, "asked"), "utf8").trim()).toBe(
      `list --changed ${base} --filesOnly`,
    );
  });

  it("runs a test that names a changed stylesheet by its path, which no import reaches", () => {
    edit("src/components/board/board.module.css", "{}", "{ color: red; }");
    expect(plan().unit).toBe(`${UNIT} src/lib/__tests__/float-tokens.test.ts`);
  });

  it("runs a test that names a changed file of its own folder by its bare name", () => {
    edit("src/components/inbox/Inbox.tsx", "1", "2");
    expect(plan().unit).toBe(`${UNIT} src/components/inbox/off-board.test.ts`);
  });

  it("runs each test once, whether the change reaches it, it names the file, or both", () => {
    edit("src/components/board/board.module.css", "{}", "{ color: red; }");
    edit("src/lib/thing.ts", "1", "2");
    writeFileSync(
      path.join(state, "reached"),
      "src/lib/thing.test.ts\nsrc/lib/__tests__/float-tokens.test.ts\n",
    );
    expect(plan().unit).toBe(
      `${UNIT} src/lib/__tests__/float-tokens.test.ts src/lib/thing.test.ts`,
    );
  });

  it("runs no unit test when nothing reaches or names the change", () => {
    write("README.md", "words\n");
    const round = plan();
    expect(round.unit).toBe("");
    expect(round.said).toContain("check: no unit test reaches the change or names a changed file");
  });

  it.each([
    ["vitest.config.ts", "{}", "{ test: {} }"],
    ["src/test/setup.ts", "setup", "setup, changed"],
    ["package.json", "{}", '{ "name": "x" }'],
    ["package-lock.json", "{}", '{ "name": "x" }'],
  ])("runs every unit test, in CI's image, when %s changed", (file, from, to) => {
    edit(file, from, to);
    expect(plan().unit).toBe(UNIT);
  });
});

describe(".setmaat/check.sh, the fast checks", () => {
  it("keeps the caches of Prettier and ESLint in node_modules, which git ignores", () => {
    const said = plan().said;
    expect(said).toContain("npm run format:check -- --cache --cache-location node_modules/.cache/");
    expect(said).toContain("npm run lint -- --cache --cache-location node_modules/.cache/");
    const ignored = execFileSync(
      "git",
      [
        "check-ignore",
        "node_modules/.cache/prettier/.prettier-cache",
        "node_modules/.cache/eslint/x",
      ],
      { cwd: ROOT, encoding: "utf8" },
    );
    expect(ignored.trim().split("\n")).toHaveLength(2);
  });

  it("stays at low priority with at most four Playwright workers", () => {
    expect(plan().said).toMatch(/^plan: nice -n 10 npm run typecheck$/m);
    const e2e = readFileSync(path.join(ROOT, ".setmaat/e2e.sh"), "utf8");
    expect(e2e).toMatch(/nice -n 10 env CI=1 PORT=\$port npm run test:e2e -- --workers=4 "\$@"/);
  });
});

describe(".setmaat/rounds.mjs failed", () => {
  it("names the files of specs that failed every try, and not a flaky one", () => {
    const report = path.join(repo, "report.json");
    writeFileSync(
      report,
      JSON.stringify({
        suites: [
          {
            file: "board.spec.ts",
            specs: [{ ok: true, file: "board.spec.ts" }],
            suites: [{ specs: [{ ok: false, file: "board.spec.ts" }] }],
          },
          { file: "flaky.spec.ts", specs: [{ ok: true, file: "flaky.spec.ts" }] },
          { file: "mail.spec.ts", specs: [{ ok: false, file: "mail.spec.ts" }] },
        ],
      }),
    );
    const said = execFileSync("node", [".setmaat/rounds.mjs", "failed", report], {
      cwd: repo,
      encoding: "utf8",
    });
    expect(said).toBe("board.spec.ts mail.spec.ts");
  });
});

describe(".setmaat/check.sh, a flaky test", () => {
  it("prints its file, title and first error, and still passes", () => {
    const report = {
      suites: [
        {
          title: "panel.spec.ts",
          file: "panel.spec.ts",
          specs: [
            {
              title: "opens",
              ok: true,
              file: "panel.spec.ts",
              tests: [{ status: "expected", results: [{ status: "passed", errors: [] }] }],
            },
          ],
          suites: [
            {
              title: "A card",
              file: "panel.spec.ts",
              specs: [
                {
                  title: "keeps its counts",
                  ok: true,
                  file: "panel.spec.ts",
                  tests: [
                    {
                      status: "flaky",
                      results: [
                        {
                          status: "failed",
                          errors: [
                            { message: "\u001b[31mError: 2 is not 3\u001b[39m\n\n  at panel" },
                            { message: "Error: a second one" },
                          ],
                        },
                        { status: "passed", errors: [] },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    };
    /* npm and the end to end run stand in: the first passes, the second
       leaves the report of a run whose second try passed. */
    write("bin/npm", "#!/bin/sh\n");
    chmodSync(path.join(repo, "bin/npm"), 0o755);
    write("sample.json", JSON.stringify(report));
    write(
      ".setmaat/e2e.sh",
      'mkdir -p test-results\ncp sample.json "$PLAYWRIGHT_JSON_OUTPUT_FILE"\n',
    );
    /* execFileSync throws when the check does not exit 0. */
    const said = execFileSync("sh", [".setmaat/check.sh"], {
      cwd: repo,
      encoding: "utf8",
      env: {
        ...process.env,
        USHABTI_CHECK_STATE: state,
        PATH: `${path.join(repo, "bin")}:${process.env.PATH}`,
      },
    });
    expect(said.split("\n").filter((line) => line.includes("flaky"))).toEqual([
      "check: flaky: panel.spec.ts › A card › keeps its counts: Error: 2 is not 3",
    ]);
    expect(said).not.toContain("check: failed");
  });
});
