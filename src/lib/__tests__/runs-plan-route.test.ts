import { sql } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/db", () => import("@/test/db"));
vi.mock("next/headers", () => import("@/test/headers"));

const { db, pool } = await import("@/test/db");
const { PgDialect } = await import("drizzle-orm/pg-core");
const { newestLines } = await import("@/lib/runs");
const { agent, board, ok, person, project, task } = await import("@/test/route");

/** Enough lines that a read which walks one run's whole log would show it. */
const LINES = 1_000;

/** The plan of one read, run, so it says how many rows each step touched. */
async function planOf(ids: string[]): Promise<string> {
  const { sql: text, params } = new PgDialect().sqlToQuery(newestLines(ids));
  await pool.query("begin");
  try {
    await pool.query("set local enable_seqscan = off");
    await pool.query("set local enable_bitmapscan = off");
    const answer = (await pool.query(
      `explain (costs off, analyze, timing off, summary off) ${text}`,
      params,
    )) as { rows: Record<string, string>[] };
    return answer.rows.map((r) => Object.values(r)[0]).join("\n");
  } finally {
    await pool.query("rollback");
  }
}

type Run = { id: string; taskId: string; lastLog: string | null };

async function setUp(titles: string[]) {
  const owner = await person("Plan Owner");
  const p = await project(owner);
  const bot = await agent(owner, p.id, "Talker");
  const runs: { id: string }[] = [];
  for (const title of titles) {
    const t = await task(owner, p.id, title);
    runs.push((await ok(bot.api.post(`/api/tasks/${t.id}/run`, { goal: "Talk" }))).run);
  }
  return { owner, p, bot, runs };
}

async function openRuns(owner: Parameters<typeof board>[0], projectId: string): Promise<Run[]> {
  return ((await board(owner, projectId)) as { runs: Run[] }).runs;
}

describe("The newest line of each open run", { timeout: 60_000 }, () => {
  it("touches about one log row per open run, however long the log", async () => {
    const { owner, p, runs } = await setUp(["Loud", "Quiet"]);
    const [loud, quiet] = runs;
    /* A thousand lines on one run, ten to a moment as a report writes them,
       and none of the claim's: the newest is the thousandth, alone. */
    await db.execute(sql`
      insert into agent_run_log (run_id, text, created_at)
      select ${loud.id}, 'line ' || n, now() - interval '1 hour' + (n / 10) * interval '1 second'
        from generate_series(1, ${LINES}) as n`);
    await db.execute(
      sql`delete from agent_run_log where run_id = ${loud.id} and text like 'started%'`,
    );
    await pool.query("analyze agent_run_log");

    const plan = await planOf([loud.id, quiet.id]);
    expect(plan).toMatch(/Index Scan using agent_run_log_run_time_idx on agent_run_log/);
    expect(plan).not.toMatch(/Unique/);
    /* The scan stops in each run once the sort holds the whole newest moment
       and one line past it: a few rows a run, never the thousand. */
    const scanned = [...plan.matchAll(/Index Scan .* \(actual rows=([\d.]+) loops=(\d+)\)/g)];
    expect(scanned).toHaveLength(1);
    const [, perLoop, loops] = scanned[0];
    expect(Number(loops)).toBe(2);
    expect(Number(perLoop) * Number(loops)).toBeLessThan(20);

    const shown = await openRuns(owner, p.id);
    expect(shown.find((r) => r.id === loud.id)?.lastLog).toBe(`line ${LINES}`);
    expect(shown.find((r) => r.id === quiet.id)?.lastLog).toMatch(/^started/);
  });

  it("settles lines of one moment by id, as the log pages do", async () => {
    const { owner, p, bot, runs } = await setUp(["Tied"]);
    const [run] = runs;
    await db.execute(sql`
      insert into agent_run_log (run_id, text, created_at)
      select ${run.id}, 'tie ' || n, now() + interval '1 minute'
        from generate_series(1, 5) as n`);
    const { rows } = (await pool.query(
      `select text from agent_run_log where run_id = $1 order by created_at desc, id desc limit 1`,
      [run.id],
    )) as { rows: { text: string }[] };

    expect((await openRuns(owner, p.id)).find((r) => r.id === run.id)?.lastLog).toBe(rows[0].text);
    /* The panel's tail ends on the same line. */
    const tail = (await ok(bot.api.get(`/api/runs/${run.id}`))).run as {
      log: { text: string }[];
    };
    expect(tail.log.at(-1)?.text).toBe(rows[0].text);
  });

  it("shows no line for a run with none", async () => {
    const { owner, p, runs } = await setUp(["Silent", "Spoken"]);
    const [silent, spoken] = runs;
    await db.execute(sql`delete from agent_run_log where run_id = ${silent.id}`);

    const shown = await openRuns(owner, p.id);
    expect(shown.find((r) => r.id === silent.id)?.lastLog).toBeNull();
    expect(shown.find((r) => r.id === spoken.id)?.lastLog).toMatch(/^started/);
  });
});
