import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import type { ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BOARD_MJS, boardOf, fakeBoard, reply, runBoard, startBoard } from "@/test/fake-board";

vi.mock("server-only", () => ({}));
vi.mock("@/db", () => import("@/test/db"));
vi.mock("next/headers", () => import("@/test/headers"));

const { route } = await import("@/lib/api");
const { SKILL_HEADER, skillVersion } = await import("@/lib/skill-version");

/*
 * The board names the board.mjs it serves on every answer, and a copy that is
 * another one says so, or updates itself when it was told to.
 */
const OURS = readFileSync(BOARD_MJS, "utf8");
const MINE = skillVersion()!;
const OTHER = "0123456789ab";
const THIRD = "ba9876543210";

/* The check itself may run under CI or inside a run, and both keep it quiet. */
const LOUD = { CI: "", USHABTI_RUN: "", USHABTI_AUTO_UPDATE: "" };
const AUTO = { ...LOUD, USHABTI_AUTO_UPDATE: "1" };

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A copy of board.mjs in a folder of its own, beside an old SKILL.md. */
function copy(name = "ushabti-skill-") {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), name)));
  dirs.push(dir);
  const script = path.join(dir, "board.mjs");
  copyFileSync(BOARD_MJS, script);
  writeFileSync(path.join(dir, "SKILL.md"), "old skill");
  return { dir, script };
}

const ME = {
  agent: { id: "u-agent", name: "Scribe" },
  project: { id: "p1", name: "Demo", key: "T" },
};

type Served = {
  version?: string;
  skill?: Record<string, unknown>;
  refuse?: boolean;
  stream?: ServerResponse;
};

/** A board that says `version` on every answer; change `served` while it runs. */
async function versioned(served: Served) {
  return fakeBoard((asked, res) => {
    const file = /^\/skill\/(.+)$/.exec(asked.url)?.[1];
    if (file) return served.skill?.[file] ?? reply(404, "Not found.");
    if (asked.url.endsWith("/stream")) {
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.write("event: ready\ndata: {}\n\n");
      served.stream = res;
      return res;
    }
    const headers = served.version ? { [SKILL_HEADER]: served.version } : undefined;
    if (served.refuse) return reply(409, { error: "Not yours." }, headers);
    if (asked.url === "/api/agent/me") return reply(200, ME, headers);
    if (asked.url.startsWith("/api/projects/p1/activity"))
      return reply(200, { entries: [], now: "2027-01-01T10:00:00.000Z" }, headers);
    return reply(200, boardOf(), headers);
  });
}

const lines = (text: string) => text.split("\n").filter(Boolean);
const NEWER = `${OURS}\n// newer\n`;
const FRESH = { "board.mjs": reply(200, NEWER), "SKILL.md": reply(200, "new skill") };

describe("the version on every answer of the board", () => {
  const ask = (answer: () => Promise<Response>) =>
    route(answer)(new Request("http://localhost/api/x"), {});

  it("is the one update prints, on an answer and on a refusal", async () => {
    const fine = await ask(async () => Response.json({}));
    const said = fine.headers.get(SKILL_HEADER);
    expect(said).toMatch(/^[0-9a-f]{12}$/);

    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const broke = await ask(async () => {
      throw new Error("boom");
    });
    vi.restoreAllMocks();
    expect(broke.status).toBe(500);
    expect(broke.headers.get(SKILL_HEADER)).toBe(said);

    const b = await versioned({
      skill: { "board.mjs": reply(200, OURS), "SKILL.md": reply(200, "new skill") },
    });
    const out = await runBoard(b.url, ["update"], { script: copy().script, env: LOUD });
    expect(out.out).toContain(`board.mjs ${said} is already the board's`);
  });

  it("is absent from a build without the file", async () => {
    const held = globalThis as { __ushabtiSkillVersion?: string | null };
    const kept = held.__ushabtiSkillVersion;
    delete held.__ushabtiSkillVersion;
    const cwd = vi.spyOn(process, "cwd").mockReturnValue(copy().dir);
    try {
      const res = await ask(async () => Response.json({}));
      expect(res.headers.has(SKILL_HEADER)).toBe(false);
      expect(res.headers.has("x-request-id")).toBe(true);
    } finally {
      cwd.mockRestore();
      held.__ushabtiSkillVersion = kept;
    }
  });
});

describe("a copy that is not the board's", () => {
  it("says so once on stderr with the command, and stdout and the exit code stay", async () => {
    const { script } = copy();
    const served: Served = {};
    const b = await versioned(served);
    const before = await runBoard(b.url, ["me"], { script, env: LOUD });
    served.version = OTHER;
    const asked = b.calls.length;
    const after = await runBoard(b.url, ["me"], { script, env: LOUD });

    expect(before.err).toBe("");
    expect(after.out).toBe(before.out);
    expect(after.code).toBe(0);
    expect(lines(after.err)).toEqual([
      `This copy of board.mjs (${MINE}) is not the one the board serves (${OTHER}). Run: node ${script} update`,
    ]);
    // More than one answer carried the header, and none was asked for it.
    expect(asked).toBeGreaterThan(1);
    expect(b.calls.length).toBe(asked * 2);
  });

  it("quotes a path the shell would split", async () => {
    const { script } = copy("ushabti skill ");
    const b = await versioned({ version: OTHER });
    const out = await runBoard(b.url, ["me"], { script, env: LOUD });
    expect(out.err).toContain(`Run: node '${script}' update`);
  });

  it("keeps the exit code of a refusal", async () => {
    const b = await versioned({ version: OTHER, refuse: true });
    const out = await runBoard(b.url, ["me"], { env: LOUD });
    expect(out.code).toBe(9);
    expect(lines(out.err)).toHaveLength(2);
  });

  it.each([
    ["the board sends no header", undefined, {}],
    ["the copy is the board's", MINE, {}],
    ["the header is no version", "\u00a0<b>", {}],
    ["it is inside a run", OTHER, { USHABTI_RUN: "r1" }],
    ["CI is set", OTHER, { CI: "true" }],
    [
      "it is inside a run, with auto update",
      OTHER,
      { USHABTI_RUN: "r1", USHABTI_AUTO_UPDATE: "1" },
    ],
    ["CI is set, with auto update", OTHER, { CI: "true", USHABTI_AUTO_UPDATE: "1" }],
  ])("says nothing when %s", async (_, version, env) => {
    const { script } = copy();
    const b = await versioned({ version, skill: FRESH });
    const out = await runBoard(b.url, ["me"], { script, env: { ...LOUD, ...env } });
    expect(out.code).toBe(0);
    expect(out.err).toBe("");
    expect(readFileSync(script, "utf8")).toBe(OURS);
  });
});

describe("with USHABTI_AUTO_UPDATE=1", () => {
  it("the copy is the board's after the command, and stdout stays", async () => {
    const { dir, script } = copy();
    const b = await versioned({ version: OTHER, skill: FRESH });
    const plain = await runBoard(b.url, ["me"], { env: LOUD });
    const out = await runBoard(b.url, ["me"], { script, env: AUTO });

    expect(out.code).toBe(0);
    expect(out.out).toBe(plain.out);
    expect(lines(out.err)).toHaveLength(1);
    expect(out.err).toMatch(
      new RegExp(`^board\\.mjs ${MINE} -> [0-9a-f]{12}, and SKILL\\.md, from `),
    );
    expect(readFileSync(script, "utf8")).toBe(NEWER);
    expect(readFileSync(path.join(dir, "SKILL.md"), "utf8")).toBe("new skill");
    expect(readdirSync(dir).sort()).toEqual(["SKILL.md", "board.mjs"]);
    // The work came first.
    const urls = b.calls.map((c) => c.url);
    expect(urls.slice(-2).sort()).toEqual(["/skill/SKILL.md", "/skill/board.mjs"]);
  });

  it("updates after a command that was refused, and keeps its exit code", async () => {
    const { script } = copy();
    const b = await versioned({ version: OTHER, refuse: true, skill: FRESH });
    const out = await runBoard(b.url, ["me"], { script, env: AUTO });
    expect(out.code).toBe(9);
    expect(readFileSync(script, "utf8")).toBe(NEWER);
  });

  it.each([
    ["a download fails", { ...FRESH, "SKILL.md": reply(500, "down") }, "Could not fetch"],
    [
      "the file is not board.mjs",
      { ...FRESH, "board.mjs": reply(200, "<html>") },
      "is not board.mjs",
    ],
  ])("leaves both files and the exit code alone when %s", async (_, skill, why) => {
    const { dir, script } = copy();
    const b = await versioned({ version: OTHER, skill });
    const out = await runBoard(b.url, ["me"], { script, env: AUTO });
    expect(out.code).toBe(0);
    expect(lines(out.err)).toHaveLength(1);
    expect(out.err).toContain("could not be updated");
    expect(out.err).toContain(why);
    expect(readFileSync(script, "utf8")).toBe(OURS);
    expect(readFileSync(path.join(dir, "SKILL.md"), "utf8")).toBe("old skill");
  });

  it("leaves board.mjs alone when a file cannot be written", async () => {
    const { dir, script } = copy();
    rmSync(path.join(dir, "SKILL.md"));
    mkdirSync(path.join(dir, "SKILL.md"));
    const b = await versioned({ version: OTHER, skill: FRESH });
    const out = await runBoard(b.url, ["me"], { script, env: AUTO });
    expect(out.code).toBe(0);
    expect(out.err).toContain("Nothing changed.");
    expect(readFileSync(script, "utf8")).toBe(OURS);
    expect(readdirSync(dir).sort()).toEqual(["SKILL.md", "board.mjs"]);
  });
});

describe("a running watch", () => {
  const WATCH = ["watch", "--on", "mention", "--run", "echo {key}"];

  /** A watcher, and a ring of `ready`, on which it reads the board again. */
  async function watching(served: Served, env: Record<string, string>, script: string) {
    const b = await versioned(served);
    const run = startBoard(b.url, WATCH, { script, env });
    await vi.waitFor(() => expect(run.out()).toContain("listening on"), 10_000);
    const ring = async () => {
      const heard = run.out().split("listening on").length;
      served.stream!.write("event: ready\ndata: {}\n\n");
      await vi.waitFor(
        () => expect(run.out().split("listening on").length).toBe(heard + 1),
        10_000,
      );
    };
    return { run, ring };
  }

  it("says it when the board changes its version, once for each", async () => {
    const { script } = copy();
    const served: Served = { version: MINE };
    const { run, ring } = await watching(served, LOUD, script);
    expect(run.err()).toBe("");

    served.version = OTHER;
    await ring();
    await ring();
    served.version = THIRD;
    await ring();
    await vi.waitFor(() => expect(lines(run.err())).toHaveLength(2), 10_000);
    const [first, second] = lines(run.err());
    expect(first).toContain(`(${OTHER})`);
    expect(second).toContain(`(${THIRD})`);
    for (const line of [first, second]) {
      expect(line).toContain("start this watcher again");
      expect(line).toMatch(/: node \S+board\.mjs update$/);
    }
    expect(run.out()).not.toContain("not the one the board serves");
  });

  it("updates the files with USHABTI_AUTO_UPDATE=1, and keeps running", async () => {
    const { dir, script } = copy();
    const served: Served = { version: MINE, skill: FRESH };
    const { run, ring } = await watching(served, AUTO, script);
    served.version = OTHER;
    await ring();
    await vi.waitFor(() => expect(lines(run.err())).toHaveLength(1), 10_000);
    expect(run.err()).toMatch(/board\.mjs [0-9a-f]{12} -> [0-9a-f]{12}/);
    expect(run.err()).toContain("Start this watcher again to use it.");
    expect(readFileSync(script, "utf8")).toBe(NEWER);
    expect(readFileSync(path.join(dir, "SKILL.md"), "utf8")).toBe("new skill");
    await ring();
    expect(run.child.exitCode).toBeNull();
    expect(lines(run.err())).toHaveLength(1);
  });
});

describe("the words an agent reads", () => {
  it.each([
    "examples/skill/ushabti/SKILL.md",
    "website/src/content/docs/agents/skill.mdx",
    "website/src/content/docs/agents/connect.mdx",
  ])("%s names the line and the variable", (file) => {
    const text = readFileSync(path.resolve(process.cwd(), file), "utf8").replace(/\s+/g, " ");
    expect(text).toContain("This copy of board.mjs (");
    expect(text).toContain("is not the one the board serves (");
    expect(text).toContain("USHABTI_AUTO_UPDATE=1");
  });
});
