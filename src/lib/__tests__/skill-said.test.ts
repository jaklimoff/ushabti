import { describe, expect, it } from "vitest";
import { boardOf, fakeBoard, runBoard } from "@/test/fake-board";

/*
 * What people wrote comes with the answer to a report, and the real
 * commands print it: `step` and `pause` under "New on", `ask` and `finish`
 * under "Written on … before you ended". With none, and against an older
 * board whose answer has no `said`, each prints what it printed before.
 */

const RUN = { id: "r2", taskId: "t1", status: "running", agent: { id: "u-me", name: "Scribe" } };

const said = (...bodies: string[]) => ({
  said: bodies.map((body, i) => ({
    id: `c${i}`,
    author: { id: "u-ada", name: "Ada" },
    body,
    cut: false,
    createdAt: "2026-12-26T10:00:00.000Z",
  })),
  saidMore: 0,
});

/** A board whose reports answer, in turn, with each of `answers`. */
async function board(answers: Record<string, unknown>[], control = "resume") {
  let reports = 0;
  const { url, writes } = await fakeBoard(({ method, url }) => {
    if (url === "/api/agent/me")
      return { agent: { id: "u-me", name: "Scribe" }, project: { id: "p1" } };
    if (url === "/api/projects/p1/board")
      return boardOf({ tasks: [{ id: "t1", key: "T-1", title: "One", values: {} }], runs: [RUN] });
    if (method === "PATCH" && url === "/api/runs/r2") {
      const extra = answers[Math.min(reports, answers.length - 1)] ?? {};
      reports += 1;
      return { run: RUN, control: null, ...extra };
    }
    if (method === "GET" && url === "/api/runs/r2")
      return { run: { ...RUN, control, endedAt: null } };
    if (method === "POST") return { comment: { id: "mine" } };
    return {};
  });
  return { url, writes };
}

const COMMANDS: { args: string[]; before: string; reports: number }[] = [
  { args: ["step", "T-1", "--say", "Tests"], before: "control: none\n", reports: 1 },
  {
    args: ["pause", "T-1", "--every", "1"],
    before: "T-1: paused. Waiting for Resume.\nT-1: resumed. control: none\n",
    reports: 2,
  },
  {
    args: ["ask", "T-1", "Which one?"],
    before: "T-1: waiting for an answer. End your session now.\n",
    reports: 1,
  },
  { args: ["finish", "T-1"], before: "T-1: run done\n", reports: 1 },
  {
    args: ["finish", "T-1", "--to", "review"],
    before: "T-1: waiting for review. End your session now.\n",
    reports: 1,
  },
];

const run = (url: string, args: string[]) => runBoard(url, args, { killAfter: 15_000 });

describe("board.mjs prints what people wrote since the last report", () => {
  for (const { args, before } of COMMANDS) {
    const name = args
      .slice(0, 1)
      .concat(args.includes("--to") ? ["--to"] : [])
      .join(" ");

    it(`${name} prints what it printed before when nothing was written`, async () => {
      const none = await board([{ said: [], saidMore: 0 }]);
      const today = await run(none.url, args);
      expect(today.code, today.err).toBe(0);
      expect(today.out).toBe(before);

      // An older board answers with no `said` at all.
      const older = await board([{}]);
      const old = await run(older.url, args);
      expect(old.code, old.err).toBe(0);
      expect(old.out).toBe(before);
    }, 30_000);
  }

  it("step prints the control word first, then each comment as task does", async () => {
    const b = await board([said("Stop using Redis, use Postgres instead.", "And add a test.")]);
    const { code, out, err } = await run(b.url, ["step", "T-1", "--say", "Tests"]);
    expect(code, err).toBe(0);
    expect(out).toBe(
      [
        "control: none",
        "New on T-1 since your last report. Read it before you go on:",
        "  Ada: Stop using Redis, use Postgres instead.",
        "  Ada: And add a test.",
        "",
      ].join("\n"),
    );
  });

  it("says where the rest is when a comment was cut or older ones were left out", async () => {
    const cut = said("x".repeat(10) + "…");
    cut.said[0].cut = true;
    const b = await board([cut]);
    expect((await run(b.url, ["step", "T-1"])).out).toContain("\nThe rest is in: task T-1\n");

    const more = await board([{ ...said("Newest"), saidMore: 3 }]);
    expect((await run(more.url, ["step", "T-1"])).out).toMatch(
      /Newest\nThe rest is in: task T-1\n$/,
    );
  });

  it("pause prints them for each report it sends, and what came during the pause when it ends", async () => {
    const b = await board([said("Before the pause"), said("During the pause")]);
    const { code, out, err } = await run(b.url, ["pause", "T-1", "--every", "1"]);
    expect(code, err).toBe(0);
    expect(out).toBe(
      [
        "T-1: paused. Waiting for Resume.",
        "New on T-1 since your last report. Read it before you go on:",
        "  Ada: Before the pause",
        "T-1: resumed. control: none",
        "New on T-1 since your last report. Read it before you go on:",
        "  Ada: During the pause",
        "",
      ].join("\n"),
    );
  });

  it("a Stop during a pause reports once more, so what came during it is printed", async () => {
    const b = await board([{ said: [] }, said("Stop, it is done elsewhere")], "stop");
    const { code, out, err } = await run(b.url, ["pause", "T-1", "--every", "1"]);
    expect(code, err).toBe(0);
    expect(out).toBe(
      [
        "T-1: paused. Waiting for Resume.",
        "control: stop",
        "New on T-1 since your last report. Read it before you go on:",
        "  Ada: Stop, it is done elsewhere",
        "",
      ].join("\n"),
    );
    // The report that ends the wait says paused again: it obeys no Stop for the agent.
    expect(b.writes.filter((w) => w.method === "PATCH").map((w) => w.body)).toEqual([
      { status: "paused", step: "Paused", log: "paused" },
      { status: "paused" },
    ]);
  });

  for (const { args, before } of COMMANDS.filter((c) => ["ask", "finish"].includes(c.args[0]))) {
    it(`${args.join(" ")} prints them after its own line, as written before the end`, async () => {
      const b = await board([said("One more thing")]);
      const { code, out, err } = await run(b.url, args);
      expect(code, err).toBe(0);
      expect(out).toBe(
        before + ["Written on T-1 before you ended:", "  Ada: One more thing", ""].join("\n"),
      );
    });
  }
});
