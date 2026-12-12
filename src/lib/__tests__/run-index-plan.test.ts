import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/db", () => import("@/test/db"));
vi.mock("next/headers", () => import("@/test/headers"));
/* The unready sweep runs only with a bucket. It removes no object here: the
   seeded files are ready or young, so the sweep deletes nothing. */
vi.mock("@/lib/attachments", async (real) => ({
  ...(await real<typeof import("@/lib/attachments")>()),
  attachmentsOn: () => true,
}));

const { db, pool } = await import("@/test/db");
const { sql } = await import("drizzle-orm");
const { loadOpenRuns, loadStoppedRuns } = await import("@/lib/runs");
const { listBoards, listProjectsNow, pulseBoards } = await import("@/lib/queries");
const { agent, person, project, task } = await import("@/test/route");

/** Enough closed runs and ready files that a read which walked them would show. */
const HISTORY = 3_000;
/**
 * The open runs of the other teams on the same database, and their history.
 * One project among many holds a small share of the table, which is what
 * tells the planner that the open runs of one project are few.
 */
const ELSEWHERE = 2_000;
const ELSEWHERE_HISTORY = 60_000;
const TEAMS = 40;

type Statement = { sql: string; params: unknown[] };

/**
 * The statements one read sends, caught on their way to the database, so the
 * plan is the plan of the read itself and not of a copy of it.
 */
async function sent(read: () => Promise<unknown>): Promise<Statement[]> {
  const client = (db as unknown as { $client: { query: (...a: unknown[]) => unknown } }).$client;
  const original = client.query.bind(client);
  const seen: Statement[] = [];
  const spy = vi.spyOn(client, "query").mockImplementation((...a: unknown[]) => {
    seen.push({ sql: a[0] as string, params: (a[1] as unknown[]) ?? [] });
    return original(...a);
  });
  try {
    await read();
  } finally {
    spy.mockRestore();
  }
  return seen;
}

/** The plan of one statement, with the scans that would hide an index switched off. */
async function planOf({ sql, params }: Statement): Promise<string> {
  await pool.query("begin");
  try {
    await pool.query("set local enable_seqscan = off");
    await pool.query("set local enable_bitmapscan = off");
    const answer = (await pool.query(`explain (costs off) ${sql}`, params)) as {
      rows: Record<string, string>[];
    };
    return answer.rows.map((r) => Object.values(r)[0]).join("\n");
  } finally {
    await pool.query("rollback");
  }
}

/** A project with a long history of closed runs and ready files, and a little that is live. */
async function seeded() {
  const owner = await person("Una Owner");
  const p = await project(owner);
  const builder = await agent(owner, p.id);
  const old = await task(owner, p.id, "Long done");
  const open = await task(owner, p.id, "Under way");
  const stopped = await task(owner, p.id, "Went quiet");
  await db.execute(sql`
    insert into agent_runs (project_id, task_id, agent_id, status, started_at, updated_at, ended_at)
    select ${p.id}::uuid, ${old.id}::uuid, ${builder.id}::uuid, 'done',
           now() - interval '1 year' + make_interval(secs => g),
           now() - interval '1 year' + make_interval(secs => g),
           now() - interval '1 year' + make_interval(secs => g)
      from generate_series(1, ${HISTORY}) g`);
  await db.execute(sql`
    insert into agent_runs (project_id, task_id, agent_id, status, updated_at, ended_at)
    values (${p.id}::uuid, ${open.id}::uuid, ${builder.id}::uuid, 'running', now(), null),
           -- Closed by the lease: its last word came long before it ended.
           (${p.id}::uuid, ${stopped.id}::uuid, ${builder.id}::uuid, 'lost',
            now() - interval '1 day', now())`);
  await db.execute(sql`
    insert into attachments (project_id, task_id, uploader_id, key, name, mime, size, created_at, ready_at)
    select ${p.id}::uuid, ${old.id}::uuid, ${owner.id}::uuid, 'k/' || g, 'f' || g || '.png',
           'image/png', 10, now() - interval '1 year', now() - interval '1 year'
      from generate_series(1, ${HISTORY}) g`);
  await db.execute(sql`
    insert into attachments (project_id, task_id, uploader_id, key, name, mime, size)
    values (${p.id}::uuid, ${open.id}::uuid, ${owner.id}::uuid, 'k/new', 'new.png', 'image/png', 10)`);
  /* Other teams are at work too, with long histories of their own. Many
     teams, because the planner guesses one project's share of the runs from
     how many projects there are: with two, every project holds half. */
  const stranger = await person("Sam Elsewhere");
  const otherAgent = await agent(stranger, (await project(stranger, "Elsewhere 0")).id);
  const teams = [];
  for (let i = 1; i < TEAMS; i++) teams.push((await project(stranger, `Elsewhere ${i}`)).id);
  const ids = sql`array[${sql.join(
    teams.map((id) => sql`${id}::uuid`),
    sql`, `,
  )}]`;
  await db.execute(sql`
    with made as (
      insert into tasks (project_id, number, title, position, created_by)
      select (${ids})[1 + g % ${teams.length}], 10000 + g, 'Busy ' || g,
             lpad(g::text, 8, '0'), ${stranger.id}::uuid
        from generate_series(1, ${ELSEWHERE}) g
      returning id, project_id),
    running as (
      insert into agent_runs (project_id, task_id, agent_id, status)
      select project_id, id, ${otherAgent.id}::uuid, 'running' from made)
    insert into agent_runs (project_id, task_id, agent_id, status, started_at, updated_at, ended_at)
    select project_id, id, ${otherAgent.id}::uuid, 'done',
           now() - interval '1 year', now() - interval '1 year', now() - interval '1 year'
      from made, generate_series(1, ${ELSEWHERE_HISTORY / ELSEWHERE})`);
  await pool.query("analyze tasks");
  await pool.query("analyze agent_runs");
  await pool.query("analyze attachments");
  return { owner, p, open, stopped };
}

/** The one statement of a read that this pattern names. */
function one(statements: Statement[], pattern: RegExp): Statement {
  const hits = statements.filter((s) => pattern.test(s.sql));
  expect(hits).toHaveLength(1);
  return hits[0];
}

let seed: Awaited<ReturnType<typeof seeded>>;
beforeAll(async () => {
  seed = await seeded();
}, 60_000);

afterEach(() => vi.restoreAllMocks());

const LEASE_LOOK =
  /^select "id" from "agent_runs" where \("agent_runs"\."ended_at" is null .* limit/;
const OPEN_RUNS =
  /^select "agent_runs"\."(id|project_id)".* from "agent_runs" .*"agent_runs"\."ended_at" is null.* order by "agent_runs"\."started_at"/s;
const OPEN_INDEX = /Index Scan using agent_runs_open_project_idx on agent_runs/;

describe("The live reads of runs and files skip the history", { timeout: 60_000 }, () => {
  it("finds a board's open runs, its lease look and its unready files by the partial indexes", async () => {
    const { p, open } = seed;
    let runs: Awaited<ReturnType<typeof loadOpenRuns>> = [];
    const statements = await sent(async () => {
      runs = await loadOpenRuns(p.id);
    });
    expect(runs.map((r) => r.taskId)).toEqual([open.id]);

    expect(await planOf(one(statements, LEASE_LOOK))).toMatch(OPEN_INDEX);
    expect(await planOf(one(statements, OPEN_RUNS))).toMatch(OPEN_INDEX);
    const sweep = await planOf(one(statements, /^delete from "attachments"/));
    expect(sweep).toMatch(/Index Scan using attachments_unready_idx on attachments/);
    /* Only the young unready file is left, and it is too young to sweep. */
    const [{ n }] = (
      await pool.query("select count(*)::int as n from attachments where ready_at is null")
    ).rows as { n: number }[];
    expect(n).toBe(1);
  });

  it("finds a board's stopped runs by the lost-runs index", async () => {
    const { p, stopped } = seed;
    let lost: Awaited<ReturnType<typeof loadStoppedRuns>> = [];
    const statements = await sent(async () => {
      lost = await loadStoppedRuns(p.id);
    });
    expect(lost.map((r) => r.taskId)).toEqual([stopped.id]);
    const plan = await planOf(one(statements, /"agent_runs"\."status" = \$\d+/));
    expect(plan).toMatch(/Index Scan using agent_runs_lost_project_idx on agent_runs\n/);
  });

  it("counts and reads the open runs of Home and the sidebar by the open-runs index", async () => {
    const { owner, p } = seed;
    const statements = await sent(() => listProjectsNow(owner.id));
    const counts = await planOf(one(statements, /^select "projects"\."id".*r\.ended_at is null/s));
    /* The two counts, waiting and handed over, each find their runs by it. */
    expect(
      counts.match(/Index Scan using agent_runs_open_project_idx on agent_runs r/g),
    ).toHaveLength(2);
    expect(await planOf(one(statements, LEASE_LOOK))).toMatch(OPEN_INDEX);
    expect(await planOf(one(statements, OPEN_RUNS))).toMatch(OPEN_INDEX);

    for (const read of [() => pulseBoards([p.id], owner.id), () => listBoards([p.id])]) {
      const parts = await sent(read);
      expect(await planOf(one(parts, OPEN_RUNS))).toMatch(OPEN_INDEX);
    }
  });
});
