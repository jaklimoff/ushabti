import { describe, expect, it, vi } from "vitest";

/**
 * The door a dying heartbeat knocks on.
 *
 * `PATCH /api/runs/{id}` is a server route, so the test hands it a database
 * that writes nothing and a board that is already made up. What it reads is
 * the one decision the route makes about `lost`: whose run it is, and whether
 * that run stopped on purpose.
 */
const fake = vi.hoisted(() => {
  const sets: Record<string, unknown>[] = [];
  /** What the report did, in order: the lock, the read of the words, the write. */
  const order: string[] = [];
  const chain = {
    set: (values: Record<string, unknown>) => {
      order.push("update run");
      sets.push(values);
      return chain;
    },
    where: () => chain,
    returning: () =>
      Promise.resolve([
        {
          updatedAt: new Date("2026-09-21T16:42:29.497Z"),
          reportDueAt: null,
          endedAt: new Date("2026-09-21T16:42:29.497Z"),
        },
      ]),
  };
  const db = {
    update: () => chain,
    transaction: (run: (tx: unknown) => Promise<unknown>) => run(db),
  };
  let status = "running";
  const ring = vi.fn(async () => undefined);
  return {
    sets,
    order,
    db,
    ring,
    runs: (next: string) => {
      status = next;
    },
    context: () => ({
      id: "run-1",
      projectId: "project-1",
      taskId: "task-1",
      agentId: "agent-1",
      status,
      control: null,
      endedAt: null,
    }),
  };
});

vi.mock("server-only", () => ({}));
vi.mock("@/db", () => ({ db: fake.db }));
vi.mock("@/lib/task-locks", () => ({
  lockTasks: vi.fn(async (_tx: unknown, ids: string[]) => void fake.order.push(`lock ${ids}`)),
}));
vi.mock("@/lib/run-said", () => ({
  readSaid: vi.fn(async () => {
    fake.order.push("read said");
    return { said: [], saidMore: 0 };
  }),
}));
vi.mock("@/lib/activity", () => ({ logActivityIn: vi.fn(async () => fake.ring) }));
vi.mock("@/lib/runs", () => ({
  addLog: vi.fn(),
  asMoments: (row: { updatedAt: Date; reportDueAt: Date | null; endedAt: Date | null }) => ({
    updatedAt: row.updatedAt.toISOString(),
    reportDueAt: row.reportDueAt?.toISOString() ?? null,
    endedAt: row.endedAt?.toISOString() ?? null,
  }),
  beat: vi.fn(),
  loadRun: vi.fn(async () => ({
    id: "run-1",
    control: null,
    status: "lost",
    updatedAt: "2026-09-21T16:42:29.497Z",
    reportDueAt: null,
    endedAt: "2026-09-21T16:42:29.497Z",
  })),
  replaceSteps: vi.fn(),
  runContext: vi.fn(async () => fake.context()),
  setCurrentStep: vi.fn(),
}));
vi.mock("@/lib/api", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/api")>();
  return {
    ...real,
    guard: vi.fn(async () => ({
      user: { id: "agent-1", kind: "agent" },
      membership: { role: "member" },
    })),
    broadcast: vi.fn(),
  };
});

const { PATCH } = await import("@/app/api/runs/[runId]/route");
const { logActivityIn } = await import("@/lib/activity");
const { runContext } = await import("@/lib/runs");
const { HttpError } = await import("@/lib/auth");

/** One report, as the agent's client sends it. */
async function report(body: unknown) {
  const req = new Request("http://board/api/runs/run-1", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const res = await PATCH(req, { params: Promise.resolve({ runId: "run-1" }) });
  return { status: res.status, body: await res.json() };
}

describe("a lost report", () => {
  it("closes a run that was still running", async () => {
    fake.runs("running");
    vi.mocked(logActivityIn).mockClear();
    fake.ring.mockClear();
    const res = await report({ status: "lost", log: "the agent was stopped" });
    expect(res.status).toBe(200);
  });

  it("writes its line in the transaction, says who lost it, and rings after", async () => {
    fake.runs("running");
    vi.mocked(logActivityIn).mockClear();
    fake.ring.mockClear();
    await report({ status: "lost", log: "the agent was stopped" });
    expect(logActivityIn).toHaveBeenCalledTimes(1);
    expect(vi.mocked(logActivityIn).mock.calls[0][0]).toBe(fake.db);
    expect(vi.mocked(logActivityIn).mock.calls[0][1][0].data).toEqual({
      action: "lost",
      by: "agent",
    });
    expect(fake.ring).toHaveBeenCalledTimes(1);
  });

  it("is refused on a hand-over, which somebody else now holds", async () => {
    fake.runs("handed_over");
    const res = await report({ status: "lost", log: "the agent was stopped" });
    expect(res.status).toBe(409);
    expect(res.body.error).toBe("That run waits on purpose, so a lost report cannot end it.");
  });

  it("is refused on a run that asked a person a question", async () => {
    fake.runs("waiting");
    const res = await report({ status: "lost", log: "the agent was stopped" });
    expect(res.status).toBe(409);
  });

  it("leaves every other word a waiting run may say alone", async () => {
    // The agent that picks the work up again still reports, and the one that
    // finishes still finishes. Only `lost` is refused.
    fake.runs("waiting");
    expect((await report({ status: "running", step: "Writing the tests" })).status).toBe(200);
    expect((await report({ status: "done", log: "opened PR #124" })).status).toBe(200);
  });
});

describe("the moment a run begins to wait", () => {
  it("is written when the run asks, and the ask is not emailed yet", async () => {
    fake.runs("running");
    fake.sets.length = 0;
    await report({ status: "waiting", step: "Which queue?" });
    expect(fake.sets[0].askedAt).toBeInstanceOf(Date);
    expect(fake.sets[0]).toHaveProperty("askMailedAt", null);
  });

  it("stays where it was when a waiting run says waiting again", async () => {
    // The same question, so its one email keeps its clock and its mark.
    fake.runs("waiting");
    fake.sets.length = 0;
    await report({ status: "waiting", step: "Which queue?" });
    expect(fake.sets[0]).not.toHaveProperty("askedAt");
    expect(fake.sets[0]).not.toHaveProperty("askMailedAt");
  });

  it("is not written by a report that does not wait", async () => {
    fake.runs("waiting");
    fake.sets.length = 0;
    await report({ status: "running", step: "Reading the answer" });
    expect(fake.sets[0]).not.toHaveProperty("askedAt");
  });
});

/* `runContext` answers 404 for a run whose task is deleted. The report then
   ends before it writes: no row, no line, no ring. */
describe("a report on a run whose task is deleted", () => {
  it("answers 404 and writes nothing", async () => {
    vi.mocked(runContext).mockRejectedValueOnce(new HttpError(404, "Run not found."));
    vi.mocked(logActivityIn).mockClear();
    fake.ring.mockClear();
    fake.sets.length = 0;
    const res = await report({ status: "done", step: "Finished", log: "opened PR #125" });
    expect(res.status).toBe(404);
    expect(res.body.error).toBe("Run not found.");
    expect(fake.sets).toEqual([]);
    expect(logActivityIn).not.toHaveBeenCalled();
    expect(fake.ring).not.toHaveBeenCalled();
  });
});

describe("a report and the words it hands over", () => {
  it("takes the task's row, then reads what was said, then writes the run", async () => {
    fake.runs("running");
    fake.order.length = 0;
    fake.sets.length = 0;
    const res = await report({ step: "Writing the tests" });
    expect(fake.order).toEqual(["lock task-1", "read said", "update run"]);
    expect(res.body).toMatchObject({ control: null, said: [], saidMore: 0 });
    // The database's clock, which the comment route reads too.
    expect(fake.sets[0].updatedAt).not.toBeInstanceOf(Date);
  });

  it("a beat takes no lock, reads nothing and answers with no said", async () => {
    fake.runs("running");
    fake.order.length = 0;
    const res = await report({ beat: true });
    expect(fake.order).toEqual([]);
    expect(res.body).not.toHaveProperty("said");
  });

  it("a refused report reads nothing", async () => {
    fake.runs("running");
    fake.order.length = 0;
    expect((await report({ stepIndex: 1e12 })).status).toBe(400);
    expect(fake.order).toEqual([]);
  });
});
