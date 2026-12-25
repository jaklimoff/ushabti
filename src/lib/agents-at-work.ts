import { isWaiting, lifeOf } from "./run-state";
import type { AgentRunRowDTO } from "./types";

/**
 * The agents with an open run that is not waiting, in the order their runs
 * came: those at work, and those nobody has heard from.
 */
export type AgentsAtWork = { names: string[]; silent: string[] };

export type HomeRun = Pick<AgentRunRowDTO, "status" | "updatedAt" | "beatAt" | "agent">;

/**
 * Whether each agent with an open run that is not waiting is at work, by its
 * id. This is Home's one answer: the card's line and the list rows both ask
 * it, so they cannot name one agent two ways in the same render. An agent is
 * silent only when every run it holds is: one run that reports, or only
 * beats, says the agent is there, as the board says it.
 */
export function heardFrom(
  runs: HomeRun[],
  now: number = Date.now(),
): Map<string, { name: string; alive: boolean }> {
  const heard = new Map<string, { name: string; alive: boolean }>();
  for (const run of runs) {
    if (isWaiting(run.status)) continue;
    const alive = lifeOf(run, now) !== "silent";
    const seen = heard.get(run.agent.id);
    heard.set(run.agent.id, { name: run.agent.name, alive: (seen?.alive ?? false) || alive });
  }
  return heard;
}

export function agentsAtWork(runs: HomeRun[], now: number = Date.now()): AgentsAtWork {
  const all = [...heardFrom(runs, now).values()];
  return {
    names: all.filter((a) => a.alive).map((a) => a.name),
    silent: all.filter((a) => !a.alive).map((a) => a.name),
  };
}

/** An agent at work, as a page that follows every project names it. */
export type AgentAtWork = {
  id: string;
  name: string;
  /** The task of its newest report. */
  taskKey: string | null;
  /** Its newest report. */
  reportedAt: string;
  /** False when nobody has heard from it: silent, as Home says. */
  working: boolean;
};

/**
 * The agents at work, one each, by the same rule `agentsAtWork` reads, so a
 * page that follows every project and Home cannot name one agent two ways.
 */
export function agentsNamed(
  runs: (HomeRun & { taskKey: string | null })[],
  now: number = Date.now(),
): AgentAtWork[] {
  const newest = new Map<string, (typeof runs)[number]>();
  for (const run of runs) {
    if (isWaiting(run.status)) continue;
    const seen = newest.get(run.agent.id);
    if (!seen || Date.parse(run.updatedAt) > Date.parse(seen.updatedAt))
      newest.set(run.agent.id, run);
  }
  return [...heardFrom(runs, now)].map(([id, { name, alive }]) => {
    const run = newest.get(id)!;
    return { id, name, taskKey: run.taskKey, reportedAt: run.updatedAt, working: alive };
  });
}
