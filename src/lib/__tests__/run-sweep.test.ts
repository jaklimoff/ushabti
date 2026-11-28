import { sql } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/db", () => import("@/test/db"));
vi.mock("next/headers", () => import("@/test/headers"));

/*
 * The lease's sweep closes a run, writes its log line and writes its feed
 * line. `fail` makes the next feed line the sweep writes throw, so a test can
 * stand where a dead process or a refused insert would.
 */
const hook = vi.hoisted(() => ({ fail: false }));
vi.mock("@/lib/activity", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/activity")>();
  return {
    ...real,
    logActivityIn: async (...args: Parameters<typeof real.logActivityIn>) => {
      const [, entries] = args;
      if (hook.fail && entries.some((e) => e.data?.action === "lost")) {
        hook.fail = false;
        throw new Error("the feed refused the line");
      }
      return real.logActivityIn(...args);
    },
  };
});

const { db } = await import("@/db");
const { agent, api, backdateRun, board, ok, person, project, task } = await import("@/test/route");

afterEach(() => {
  hook.fail = false;
});

const LOST_LINE = "no word from the agent, so the board closed the run";

async function claim(bot: Awaited<ReturnType<typeof agent>>, taskId: string) {
  return (await ok(bot.api.post(`/api/tasks/${taskId}/run`, { goal: "Work" }))).run as {
    id: string;
  };
}

async function row(runId: string) {
  const { rows } = await db.execute<{ status: string; ended_at: unknown }>(
    sql`select status, ended_at from agent_runs where id = ${runId}`,
  );
  return rows[0];
}

/** The `lost` feed lines on one task. */
async function lostLines(taskId: string) {
  const { rows } = await db.execute<{ data: Record<string, unknown> }>(
    sql`select data from activity
         where task_id = ${taskId} and kind = 'run' and data->>'action' = 'lost'`,
  );
  return rows.map((r) => r.data);
}

/** How many times the run's own log says the lease closed it. */
async function lostLogs(runId: string) {
  const { rows } = await db.execute<{ n: number }>(
    sql`select count(*)::int as n from agent_run_log where run_id = ${runId} and text = ${LOST_LINE}`,
  );
  return rows[0].n;
}

// Each test claims runs and reads the board several times; under a full
// parallel run that takes longer than the default five seconds.
describe("One sweep of the lease", () => {
  it("closes the silent run and leaves the waiting and the handed-over ones alone", async () => {
    const owner = await person("Sweep Owner");
    const p = await project(owner);
    const bot = await agent(owner, p.id, "Builder");
    const [quiet, asking, handing] = [
      await task(owner, p.id, "Make the queue retry"),
      await task(owner, p.id, "Ask about the queue"),
      await task(owner, p.id, "Hand the queue on"),
    ];
    const running = await claim(bot, quiet.id);
    const waiting = await claim(bot, asking.id);
    const handed = await claim(bot, handing.id);
    await ok(bot.api.patch(`/api/runs/${waiting.id}`, { status: "waiting", step: "Which one?" }));
    await ok(bot.api.patch(`/api/runs/${handed.id}`, { status: "handed_over", step: "review" }));
    for (const run of [running, waiting, handed]) await backdateRun(run.id, 45);

    await board(owner, p.id);

    expect(await row(running.id)).toMatchObject({ status: "lost" });
    expect(await row(waiting.id)).toMatchObject({ status: "waiting", ended_at: null });
    expect(await row(handed.id)).toMatchObject({ status: "handed_over", ended_at: null });

    expect(await lostLines(quiet.id)).toEqual([{ action: "lost", by: "lease" }]);
    expect(await lostLines(asking.id)).toEqual([]);
    expect(await lostLines(handing.id)).toEqual([]);

    expect(await lostLogs(running.id)).toBe(1);
    expect(await lostLogs(waiting.id)).toBe(0);
    expect(await lostLogs(handed.id)).toBe(0);
  }, 30_000);

  it("leaves the run open when its feed line fails, and the next read closes it once", async () => {
    const owner = await person("Sweep Owner");
    const p = await project(owner);
    const bot = await agent(owner, p.id, "Builder");
    const t = await task(owner, p.id, "Make the queue retry");
    const run = await claim(bot, t.id);
    await backdateRun(run.id, 45);

    hook.fail = true;
    const failed = await api(owner).get(`/api/projects/${p.id}/board`);
    expect(failed.ok).toBe(false);
    expect(hook.fail).toBe(false);

    // Nothing of the sweep committed: the run is still open, with no line.
    expect(await row(run.id)).toMatchObject({ status: "running", ended_at: null });
    expect(await lostLines(t.id)).toEqual([]);
    expect(await lostLogs(run.id)).toBe(0);

    await board(owner, p.id);

    expect(await row(run.id)).toMatchObject({ status: "lost" });
    expect(await lostLines(t.id)).toEqual([{ action: "lost", by: "lease" }]);
    expect(await lostLogs(run.id)).toBe(1);
  }, 30_000);
});
