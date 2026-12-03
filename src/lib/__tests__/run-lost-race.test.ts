import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/db", () => import("@/test/db"));
vi.mock("next/headers", () => import("@/test/headers"));

/*
 * The route reads the run before its transaction. `between` runs once, right
 * after that read and before the write, which is where a hand-over that
 * commits at the same moment lands on the server.
 */
const hook = vi.hoisted(() => ({ between: null as null | (() => Promise<void>) }));
vi.mock("@/lib/runs", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/runs")>();
  return {
    ...real,
    runContext: async (runId: string) => {
      const read = await real.runContext(runId);
      const between = hook.between;
      hook.between = null;
      if (between) await between();
      return read;
    },
  };
});

const { db } = await import("@/db");
const { agentRuns } = await import("@/db/schema");
const { agent, ok, person, project, task } = await import("@/test/route");
const { LOST_ON_WAITING } = await import("@/lib/run-state");

async function setUp() {
  const owner = await person("Race Owner");
  const p = await project(owner);
  const t = await task(owner, p.id, "A run that hands over");
  const bot = await agent(owner, p.id, "Racer");
  const { run } = await ok<{ run: { id: string } }>(
    bot.api.post(`/api/tasks/${t.id}/run`, { goal: "Work" }),
  );
  return { bot, run };
}

async function row(runId: string) {
  const [r] = await db
    .select({ status: agentRuns.status, step: agentRuns.step, endedAt: agentRuns.endedAt })
    .from(agentRuns)
    .where(eq(agentRuns.id, runId));
  return r;
}

describe("A lost report that races a hand-over", () => {
  it("leaves the run handed over and answers 409", async () => {
    const { bot, run } = await setUp();
    hook.between = async () => {
      await ok(bot.api.patch(`/api/runs/${run.id}`, { status: "handed_over", step: "review" }));
    };

    const res = await bot.api.patch(`/api/runs/${run.id}`, {
      status: "lost",
      log: "the agent was stopped",
    });

    expect(hook.between).toBeNull();
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe(LOST_ON_WAITING);
    expect(await row(run.id)).toEqual({ status: "handed_over", step: "review", endedAt: null });
  });

  it("leaves a run that began to wait waiting", async () => {
    const { bot, run } = await setUp();
    hook.between = async () => {
      await ok(bot.api.patch(`/api/runs/${run.id}`, { status: "waiting", step: "Which queue?" }));
    };

    const res = await bot.api.patch(`/api/runs/${run.id}`, { status: "lost" });

    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe(LOST_ON_WAITING);
    expect((await row(run.id)).status).toBe("waiting");
  });

  it("still says the run is over when it ended in between", async () => {
    const { bot, run } = await setUp();
    hook.between = async () => {
      await ok(bot.api.patch(`/api/runs/${run.id}`, { status: "done" }));
    };

    const res = await bot.api.patch(`/api/runs/${run.id}`, { status: "lost" });

    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("That run is over.");
    expect((await row(run.id)).status).toBe("done");
  });

  it("still closes a run that kept running", async () => {
    const { bot, run } = await setUp();

    const res = await bot.api.patch(`/api/runs/${run.id}`, { status: "lost" });

    expect(res.status).toBe(200);
    expect((await row(run.id)).status).toBe("lost");
  });
});
