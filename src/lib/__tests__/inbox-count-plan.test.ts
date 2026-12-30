import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/db", () => import("@/test/db"));
vi.mock("next/headers", () => import("@/test/headers"));

const { db, pool } = await import("@/test/db");
const { tasks } = await import("@/db/schema");
const { rankSpread } = await import("@/lib/rank");
const { PgDialect } = await import("drizzle-orm/pg-core");
const { sql } = await import("drizzle-orm");
type SQL = import("drizzle-orm").SQL;
const { askedSql, countSql, inboxCount, linesSql } = await import("@/lib/inbox-read");
const { agent, api, board, join, ok, person, project, task } = await import("@/test/route");

/** A long history before the cursor, enough that a walk of it would show. */
const BEFORE = 3_000;
const AFTER = 3;
/** New lines nobody here may read: more than the reader's own, and few of the feed. */
const ELSEWHERE = 100;
const EVERYTHING = { kinds: [], project: null, who: "all" as const };

/** The plan of one read, run, with the scans that would hide an index switched off. */
async function planOf(query: { sql: string; params: unknown[] }): Promise<string> {
  await pool.query("begin");
  try {
    await pool.query("set local enable_seqscan = off");
    await pool.query("set local enable_bitmapscan = off");
    const answer = (await pool.query(
      `explain (costs off, analyze, timing off, summary off) ${query.sql}`,
      query.params,
    )) as { rows: Record<string, string>[] };
    return answer.rows.map((r) => Object.values(r)[0]).join("\n");
  } finally {
    await pool.query("rollback");
  }
}

/**
 * One person with a long history, a cursor after it, and three lines past it.
 *
 * The plan must win by far, or two databases with the same rows pick two
 * plans. The feed names thousands of tasks, so a skip over the tasks on
 * `activity_task_time_idx` costs far more than the project's own index. Few of
 * its lines are new, so Postgres looks up their tasks and does not walk them all.
 */
async function seeded() {
  const owner = await person("Una Owner");
  const val = await person("Val Reader");
  const p = await project(owner);
  await join(p.id, val, "member");
  // A busy project the person is not in, whose new lines are not theirs to read.
  const elsewhere = await project(owner, "Elsewhere");
  const old = await task(owner, p.id, "Busy");
  const fresh = [];
  for (let i = 0; i < AFTER; i++) fresh.push(await task(owner, p.id, `New ${i}`));
  // A board of a long-lived team holds far more tasks than new lines.
  const ranks = rankSpread(null, BEFORE);
  for (let at = 0; at < BEFORE; at += 500) {
    await db.insert(tasks).values(
      ranks.slice(at, at + 500).map((position, i) => ({
        projectId: elsewhere.id,
        number: 10_000 + at + i,
        title: `Seed ${at + i}`,
        position,
        createdBy: owner.id,
      })),
    );
  }
  const lines = (projectId: string, taskId: SQL, from: SQL, n: number, mine: boolean) => sql`
    with lines as (
      insert into activity (project_id, task_id, actor_id, kind, created_at)
      select ${projectId}::uuid, ${taskId}, ${owner.id}::uuid, 'comment',
             ${from} + make_interval(secs => g)
        from generate_series(1, ${n}) g
      returning id)
    insert into activity_concerns (activity_id, user_id, reason)
    select id, ${mine ? val.id : owner.id}::uuid, 'mention' from lines`;
  // One line each on as many of the other project's tasks.
  const spread = sql`(select id from tasks
    where project_id = ${elsewhere.id}::uuid and number = 9999 + g)`;
  const longAgo = sql`now() - interval '2 years'`;
  await db.execute(lines(p.id, sql`${old.id}::uuid`, longAgo, BEFORE, true));
  await db.execute(lines(elsewhere.id, spread, longAgo, BEFORE, false));
  // The cursor sits after the history and after the lines that made the tasks.
  await db.execute(sql`update users set inbox_seen_at = now() where id = ${val.id}`);
  for (const t of fresh)
    await db.execute(lines(p.id, sql`${t.id}::uuid`, sql`now() + interval '1 hour'`, 1, true));
  await db.execute(lines(elsewhere.id, spread, sql`now() + interval '1 hour'`, ELSEWHERE, false));
  await pool.query("analyze tasks");
  await pool.query("analyze activity");
  await pool.query("analyze activity_concerns");
  const {
    rows: [{ seenAt }],
  } = (await pool.query(
    `select to_char(inbox_seen_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "seenAt"
       from users where id = $1`,
    [val.id],
  )) as { rows: { seenAt: string }[] };
  return { owner, val, p, seenAt };
}

describe("The Inbox count", { timeout: 60_000 }, () => {
  it("walks the lines after the cursor on the feed's index, not every pointer", async () => {
    const { val, seenAt } = await seeded();
    expect(await inboxCount(val.id)).toEqual({ count: AFTER, any: true });

    const query = new PgDialect().sqlToQuery(countSql(val.id, EVERYTHING, seenAt));
    const plan = await planOf(query);
    expect(plan).toMatch(/Index (Only )?Scan using activity_project_time_idx on activity/);
    expect(plan).toMatch(/Index Cond: \(\(project_id = m\.project_id\) AND \(created_at > /);
    // Each new line asks for its one pointer by line and person, and the
    // person's other pointers are never walked.
    expect(plan).toMatch(
      /Index (Only )?Scan using activity_concerns_\w+ on activity_concerns c[^\n]*\n\s*Index Cond: \(.*activity_id = a(_\d+)?\.id\)/,
    );
    // Every node touched about as many rows as there are lines after the cursor.
    const touched = [...plan.matchAll(/actual rows=(\d+)/g)].map((m) => Number(m[1]));
    expect(touched.length).toBeGreaterThan(0);
    expect(Math.max(...touched)).toBeLessThanOrEqual(AFTER);
  });

  it("finds the waiting questions from the open runs, not from every pointer", async () => {
    const { owner, val, p } = await seeded();
    const props = ((await board(owner, p.id)) as { properties: { id: string; type: string }[] })
      .properties;
    const assignee = props.find((x) => x.type === "person")!;
    const asked = await task(owner, p.id, "Asked");
    await ok(api(owner).put(`/api/tasks/${asked.id}/values/${assignee.id}`, { value: val.id }));
    const bot = await agent(owner, p.id, "Asker");
    const { run } = await ok<{ run: { id: string } }>(
      bot.api.post(`/api/tasks/${asked.id}/run`, { goal: "Work" }),
    );
    await ok(bot.api.patch(`/api/runs/${run.id}`, { status: "waiting", step: "Which?" }));
    await pool.query("analyze activity");
    await pool.query("analyze activity_concerns");
    await pool.query("analyze agent_runs");

    const dialect = new PgDialect();
    for (const query of [askedSql(val.id), linesSql(val.id, [asked.id], sql`true`)]) {
      const plan = await planOf(dialect.sqlToQuery(query));
      const touched = [...plan.matchAll(/actual rows=(\d+)/g)].map((m) => Number(m[1]));
      expect(touched.length).toBeGreaterThan(0);
      // The history holds thousands of pointers; one task's few lines are read.
      expect(Math.max(...touched), plan).toBeLessThanOrEqual(10);
    }
  });
});
