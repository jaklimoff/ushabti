import { type SQL, sql } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { activity, agentRunLog } from "@/db/schema";

/**
 * The runs module is a server module, so the test hands it a database that
 * writes nothing and remembers everything: what was written, and what each
 * SELECT asked for. The sweep tests read the road a row takes; the history
 * tests read how many statements the answer took and in which order it comes.
 */
const fake = vi.hoisted(() => {
  type Values = Record<string, unknown>;
  type Asked = { order: unknown[]; limit: number | null; where?: unknown };
  type Builder = {
    set: () => Builder;
    where: (where?: unknown) => Builder;
    returning: () => Builder;
    values: (values: Values) => Builder;
    from: () => Builder;
    innerJoin: () => Builder;
    orderBy: (...order: unknown[]) => Builder;
    limit: (n: number) => Builder;
    then: (ok: (rows: Values[]) => unknown, fail?: (error: unknown) => unknown) => Promise<unknown>;
  };

  const writes: { table: unknown; values: Values }[] = [];
  const asked: Asked[] = [];
  let lost: Values[] = [];
  let held: Values[] = [];

  const builder = (
    rows: () => Values[],
    note?: (values: Values) => void,
    reads?: Asked,
  ): Builder => {
    const node: Builder = {
      set: () => node,
      where: (where) => {
        if (reads) reads.where = where;
        return node;
      },
      returning: () => node,
      values: (values) => {
        note?.(values);
        return node;
      },
      from: () => node,
      innerJoin: () => node,
      orderBy: (...order) => {
        if (reads) reads.order = order;
        return node;
      },
      limit: (n) => {
        if (reads) reads.limit = n;
        return node;
      },
      then: (ok, fail) => Promise.resolve(rows()).then(ok, fail),
    };
    return node;
  };

  const read = (): Builder => {
    const reads: Asked = { order: [], limit: null };
    asked.push(reads);
    const first = asked.length === 1;
    return builder(() => (first ? held : []), undefined, reads);
  };

  let transactions = 0;
  const db = {
    // The sweep's UPDATE ... RETURNING hands back the runs it closed.
    update: () => builder(() => lost),
    insert: (table: unknown) =>
      builder(
        () => [],
        (values) => writes.push({ table, values }),
      ),
    /* The sweep first looks for one run that is due, by its id alone, and
       that look is not a read of the runs. The first read after it is the
       one for the runs; anything after that is a second table, which the
       history must never need. Nothing is open after a sweep, which is the
       whole point of the sweep. */
    select: (fields?: Record<string, unknown>) =>
      fields && Object.keys(fields).length === 1 && "id" in fields
        ? builder(() => lost.map((r) => ({ id: r.id })))
        : read(),
    // The newest log line of each open run is one raw statement.
    execute: async () => ({ rows: [] }),
    // One handle for the whole transaction, as the writes inside it share one.
    transaction: async <T>(run: (tx: unknown) => Promise<T>): Promise<T> => {
      transactions += 1;
      return run(db);
    },
  };

  return {
    writes,
    asked,
    db,
    transactions: () => transactions,
    sweeps: (rows: Values[]) => {
      lost = rows;
    },
    holds: (rows: Values[]) => {
      held = rows;
    },
    forget: () => {
      writes.length = 0;
      asked.length = 0;
      lost = [];
      held = [];
      transactions = 0;
    },
  };
});

vi.mock("server-only", () => ({}));
vi.mock("@/db", () => ({ db: fake.db }));
vi.mock("../events", () => ({ publish: vi.fn() }));
// The real funnel, watched. A direct insert would write the row without it.
vi.mock("../activity", async (importOriginal) => {
  const real = await importOriginal<typeof import("../activity")>();
  return { logActivityIn: vi.fn(real.logActivityIn) };
});

const { logActivityIn } = await import("../activity");
const { loadOpenRuns, loadTaskRuns, ON_A_TASK_YOU_CAN_SEE, runContext } = await import("../runs");

/** The ORDER BY of one read, in the words Postgres is handed. */
function orderOf(reads: { order: unknown[] }): string {
  const parts = reads.order as Parameters<typeof sql.join>[0];
  return new PgDialect().sqlToQuery(sql.join(parts, sql.raw(", "))).sql;
}

/** One moment of the same day, so a test can say 11:00 and mean it. */
function at(time: string): Date {
  return new Date(`2026-09-19T${time}:00.000Z`);
}

/** A row as the one statement hands it over: the run, joined to its agent. */
function run(over: { id: string; startedAt: Date; endedAt: Date | null }) {
  return {
    taskId: "task-1",
    goal: "Write the queue tests",
    step: "Writing the tests",
    status: over.endedAt ? "done" : "running",
    control: null,
    updatedAt: over.endedAt ?? over.startedAt,
    beatAt: over.endedAt ?? over.startedAt,
    agentId: "agent-1",
    agentName: "Builder",
    agentColor: "#3fb0c8",
    ...over,
  };
}

describe("the lease closing a run nobody answered for", () => {
  beforeEach(() => {
    fake.forget();
    vi.mocked(logActivityIn).mockClear();
  });

  it("writes one activity row, and writes it through logActivityIn", async () => {
    // The moments the row comes back with: the last report, and the moment
    // the sweep stamped on it. `lostBy` reads them and names the lease.
    fake.sweeps([
      {
        id: "run-1",
        projectId: "project-1",
        taskId: "task-1",
        agentId: "agent-1",
        updatedAt: at("10:00"),
        reportDueAt: null,
        endedAt: at("11:00"),
      },
    ]);

    await loadOpenRuns("project-1");

    const rows = fake.writes.filter((w) => w.table === activity);
    expect(rows).toHaveLength(1);
    expect(logActivityIn).toHaveBeenCalledTimes(1);
    // The close and both lines are one transaction.
    expect(fake.transactions()).toBe(1);

    // The feed reads the line from the kind and the action, so both are the
    // words the sweep wrote before. The funnel writes a list, because one
    // write can touch many tasks, and stamps the moment itself so that the
    // webhook it rings names exactly the row a receiver will read back.
    const written = rows[0].values as unknown as Record<string, unknown>[];
    expect(written).toHaveLength(1);
    expect(written[0]).toMatchObject({
      projectId: "project-1",
      taskId: "task-1",
      actorId: "agent-1",
      kind: "run",
      // `lost` is one word for two endings, so the line says which.
      data: { action: "lost", by: "lease" },
    });
    expect(written[0].createdAt).toBeInstanceOf(Date);

    // The run's own log still says it in plain words.
    const log = fake.writes.filter((w) => w.table === agentRunLog);
    expect(log).toHaveLength(1);
    const lines = log[0].values as unknown as { runId: string; text: string }[];
    expect(lines).toEqual([
      { runId: "run-1", text: "no word from the agent, so the board closed the run" },
    ]);
  });

  it("writes nothing when no run missed its lease", async () => {
    fake.sweeps([]);

    await loadOpenRuns("project-1");

    expect(fake.writes).toHaveLength(0);
    expect(logActivityIn).not.toHaveBeenCalled();
    // A read that closes nothing pays for no transaction.
    expect(fake.transactions()).toBe(0);
  });
});

describe("the runs of one task", () => {
  beforeEach(() => {
    fake.forget();
    fake.sweeps([]);
  });

  it("puts the history in the order its rows read", async () => {
    await loadTaskRuns("task-1");

    // A row prints how long ago the run started, so the list is newest start
    // first. The id keeps two runs that started together in one order.
    const [history] = fake.asked;
    expect(orderOf(history)).toBe('"agent_runs"."started_at" desc, "agent_runs"."id" desc');
    // Twenty closed rows and the one run that may still be open.
    expect(history.limit).toBe(21);
  });

  it("reads the open run and the closed ones in one statement", async () => {
    fake.holds([
      run({ id: "run-3", startedAt: at("12:00"), endedAt: null }),
      run({ id: "run-2", startedAt: at("11:00"), endedAt: at("11:30") }),
      run({ id: "run-1", startedAt: at("10:00"), endedAt: at("10:40") }),
    ]);

    const { run: open, pastRuns } = await loadTaskRuns("task-1");

    // One read of the runs. A close committed between two of them could put a
    // run in both halves or in neither; the split is made off these rows.
    expect(fake.asked.filter((a) => a.limit === 21)).toHaveLength(1);
    expect(open?.id).toBe("run-3");
    expect(pastRuns.map((p) => p.id)).toEqual(["run-2", "run-1"]);
    // The open run keeps its plan and its last word: the card draws them.
    expect(open).toHaveProperty("stepsTotal");
  });

  it("reads the tail of the log in the one order every page reads", async () => {
    fake.holds([run({ id: "run-3", startedAt: at("12:00"), endedAt: null })]);

    await loadTaskRuns("task-1");

    // Lines written in one transaction share a moment, so the id settles the
    // tie, and a page cut between two of them neither repeats nor loses one.
    const tail = fake.asked.find((a) => a.limit === 41);
    expect(tail).toBeDefined();
    expect(orderOf(tail!)).toBe('"agent_run_log"."created_at" desc, "agent_run_log"."id" desc');
  });

  it("reads nothing a history row does not draw", async () => {
    fake.holds([
      run({ id: "run-2", startedAt: at("11:00"), endedAt: at("11:30") }),
      run({ id: "run-1", startedAt: at("10:00"), endedAt: at("10:40") }),
    ]);

    const { run: open, pastRuns } = await loadTaskRuns("task-1");

    expect(open).toBeNull();
    expect(pastRuns.map((p) => p.id)).toEqual(["run-2", "run-1"]);
    // One statement and no more: the steps and the log of twenty runs used to
    // be read here to fill three fields the list never drew.
    expect(fake.asked).toHaveLength(1);
    expect(pastRuns[0]).not.toHaveProperty("stepsTotal");
    expect(pastRuns[0]).not.toHaveProperty("stepsDone");
    expect(pastRuns[0]).not.toHaveProperty("lastLog");
  });
});

/*
 * A deleted task keeps its open run, because a put back has to give the work
 * back with everything else. Nothing draws that run, though, and the lease
 * leaves it open for up to half an hour — so the board must not read it, or
 * `me` counts a run on a task nobody can reach.
 */
describe("the runs the board reads", () => {
  it("asks for a task that is still there", () => {
    const said = new PgDialect().sqlToQuery(ON_A_TASK_YOU_CAN_SEE).sql;

    expect(said).toContain('"tasks"');
    expect(said).toContain('"deleted_at" is null');
    // Joined to the run rather than to any task: a row of its own, per run.
    expect(said).toContain('"agent_runs"."task_id"');
    expect(said.startsWith("exists (select 1 from")).toBe(true);
  });
});

/*
 * The run routes read a run through `runContext`. A run on a deleted task is
 * kept for a put back, but nothing may read it, report to it or steer it in
 * the meantime: the read asks the same rule the board does, and finding
 * nothing is a 404, which `board.mjs` reads as "stop work".
 */
describe("the run a route reads", () => {
  beforeEach(() => fake.forget());

  it("asks for a task that is still there", async () => {
    fake.holds([{ id: "run-1", projectId: "project-1", taskId: "task-1" }]);
    await runContext("00000000-0000-4000-8000-000000000001");
    const said = new PgDialect().sqlToQuery(fake.asked[0].where as SQL).sql;
    expect(said).toContain(new PgDialect().sqlToQuery(ON_A_TASK_YOU_CAN_SEE).sql);
  });

  it("answers 404 when the task is gone, and writes nothing", async () => {
    await expect(runContext("00000000-0000-4000-8000-000000000001")).rejects.toMatchObject({
      status: 404,
    });
    expect(fake.writes).toEqual([]);
  });
});
