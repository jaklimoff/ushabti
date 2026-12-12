import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
/* Every statement the database is sent, as its text and parameters, so a
   test can read the SQL one route ran. */
const seen = vi.hoisted(() => ({ on: false, sent: [] as { sql: string; params: unknown[] }[] }));
vi.mock("@/db", async () => {
  const { PGlite } = await import("@electric-sql/pglite");
  const query = PGlite.prototype.query;
  PGlite.prototype.query = function (this: InstanceType<typeof PGlite>, ...args) {
    if (seen.on) seen.sent.push({ sql: String(args[0]), params: (args[1] as unknown[]) ?? [] });
    return query.apply(this, args);
  } as typeof query;
  return import("@/test/db");
});
vi.mock("next/headers", () => import("@/test/headers"));

const { db } = await import("@/test/db");
const { agentRuns, projectMembers } = await import("@/db/schema");
const { and, eq } = await import("drizzle-orm");
type Sql = { sql: string; params: unknown[] };

const { agent, api, backdateRun, ok, person, project, task } = await import("@/test/route");
const { loadBoard } = await import("@/lib/queries");
const { viewQueue } = await import("@/lib/queue");
const { readAgentActs } = await import("@/lib/roles");

/*
 * A view's queue is what an agent's watcher reads after every ring. It reads
 * the live board and sweeps the lease, and nothing of the archive or of the
 * stopped runs, which `viewQueue` never draws.
 */

async function setUp() {
  const owner = await person("Queue Owner");
  const p = await project(owner);
  const bot = await agent(owner, p.id);
  const r = api(owner);
  await task(owner, p.id, "Live one");
  const old = await task(owner, p.id, "Old work");
  await ok(r.post(`/api/tasks/${old.id}/archive`));
  const claim = async (title: string) => {
    const t = await task(owner, p.id, title);
    const { run } = await ok<{ run: { id: string } }>(bot.api.post(`/api/tasks/${t.id}/run`, {}));
    return { taskId: t.id, runId: run.id };
  };
  const atWork = await claim("At work");
  /* A run the lease closed on an earlier read: a stopped run. */
  await backdateRun((await claim("Went quiet")).runId, 40);
  const { views } = await ok<{ views: { id: string }[] }>(r.get(`/api/projects/${p.id}/board`));
  /* A run whose lease runs out now, with no read since. */
  const silent = await claim("Silent now");
  await backdateRun(silent.runId, 40);
  return { p, bot, viewId: views[0].id, silent, atWork };
}

type Bot = Awaited<ReturnType<typeof agent>>;

/** The statements one read by the agent sent, and its answer. */
async function counted(bot: Bot, path: string) {
  seen.sent = [];
  seen.on = true;
  try {
    const answer = await ok(bot.api.get(path));
    return { answer, statements: [...seen.sent] };
  } finally {
    seen.on = false;
  }
}

/* What a statement filters on, so a column it only names does not count:
   the parent rows say whether a part is archived, and read no archived row. */
const whereOf = (s: Sql) => s.sql.slice(s.sql.search(/\bwhere\b/i) + 1 || s.sql.length);
const onArchived = (s: Sql) => /archived_at"? is not null/.test(whereOf(s));
const onStopped = (s: Sql) => /agent_runs/.test(s.sql) && /ended_at" is not null/.test(whereOf(s));

describe("A view's queue read", () => {
  it("runs no statement on archived tasks and none on stopped runs", async () => {
    const { p, bot, viewId } = await setUp();
    /* The first read sweeps the lease, so the second is the one an idle
       watcher pays on every ring. */
    await counted(bot, `/api/views/${viewId}/tasks`);
    const queue = await counted(bot, `/api/views/${viewId}/tasks`);
    const board = await counted(bot, `/api/projects/${p.id}/board`);
    /* The board reads both, so the test can tell them. */
    expect(board.statements.filter(onArchived)).toHaveLength(2);
    expect(board.statements.filter(onStopped)).toHaveLength(1);
    expect(queue.statements.filter(onArchived)).toEqual([]);
    expect(queue.statements.filter(onStopped)).toEqual([]);
    /* The count: the board's, less the archived list, its sums per option,
       the stopped runs and the last line each wrote, and more by the
       route's own two, the view's project and the caller read again. */
    expect(queue.statements.length).toBe(board.statements.length - 4 + 2);
  });

  it("still closes a run whose lease ran out", async () => {
    const { bot, viewId, silent, atWork } = await setUp();
    const status = async () =>
      (await db.select().from(agentRuns).where(eq(agentRuns.id, silent.runId)))[0];
    expect((await status()).endedAt).toBeNull();
    const { answer } = await counted(bot, `/api/views/${viewId}/tasks`);
    const run = await status();
    expect(run.status).toBe("lost");
    expect(run.endedAt).not.toBeNull();
    const rows = (answer as { tasks: { id: string; run: { id: string } | null }[] }).tasks;
    expect(rows.find((t) => t.id === silent.taskId)?.run).toBeNull();
    expect(rows.find((t) => t.id === atWork.taskId)?.run?.id).toBe(atWork.runId);
  });

  it("answers as the whole board's queue does for the same board", async () => {
    const { p, bot, viewId } = await setUp();
    const { answer } = await counted(bot, `/api/views/${viewId}/tasks`);
    const [m] = await db
      .select({ role: projectMembers.role, acts: projectMembers.acts })
      .from(projectMembers)
      .where(and(eq(projectMembers.projectId, p.id), eq(projectMembers.userId, bot.id)));
    const whole = await loadBoard(p.id, m.role, null, readAgentActs(m.acts));
    expect(whole.archived).toHaveLength(1);
    expect(whole.stopped).toHaveLength(2);
    expect(answer).toEqual(JSON.parse(JSON.stringify(viewQueue(whole, viewId, bot.id))));
  });
});
