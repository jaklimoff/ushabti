import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/db";
import { agentRuns } from "@/db/schema";
import { HttpError } from "@/lib/auth";
import { body, broadcast, clientIdOf, guard, humanOnly, json, route } from "@/lib/api";
import { logActivityIn } from "@/lib/activity";
import { addLog, closeRun, loadRun, runContext } from "@/lib/runs";
import { RUN_CONTROLS, type RunControl, type RunStatus } from "@/lib/types";
import { isOpen } from "@/lib/run-state";

type Ctx = { params: Promise<{ runId: string }> };

/**
 * What the Pause, Stop and Take over buttons do.
 *
 * Pause, resume and stop are requests: they write a word the agent reads on
 * its next report. Nothing here can force a process on another machine, so an
 * agent that ignores the word keeps running, and the log says so.
 *
 * Take over is not a request. It ends the run at once and gives the card back
 * to the person.
 */
export const POST = route<Ctx>(async (req, ctx) => {
  const { runId } = await ctx.params;
  // The same read the other run routes make, which is also where a run id is
  // read for shape. This route asked for four of its columns by hand.
  const context = await runContext(runId);

  const { user } = await guard(context.projectId);
  // Pause and Stop mean nothing if the agent can write them itself.
  humanOnly(user);
  if (!isOpen(context.status as RunStatus)) throw new HttpError(409, "That run is over.");

  const input = await body<{ control?: string }>(req);
  const wanted = input.control;

  if (wanted === "take_over") {
    /* The close, its log and its line are one act. The line goes last, so it
       never commits behind a watcher's cursor, and the ring waits for the
       commit, so nothing rings for a take-over that rolled back. */
    const ring = await db.transaction(async (tx) => {
      if (!(await closeRun(runId, "taken_over", tx))) {
        throw new HttpError(409, "That run is over.");
      }
      await addLog(runId, `${user.name} took the task over`, tx);
      return logActivityIn(tx, [
        {
          projectId: context.projectId,
          taskId: context.taskId,
          actorId: user.id,
          kind: "run",
          data: { action: "taken_over" },
        },
      ]);
    });
    await ring();
  } else {
    if (!RUN_CONTROLS.includes(wanted as RunControl)) {
      throw new HttpError(400, `Control must be one of: ${RUN_CONTROLS.join(", ")}, take_over.`);
    }
    /* Not `updatedAt`: that is the last thing the agent said, and the lease
       counts it. A Stop on a dead agent's card must not renew its lease. Only
       an open run takes the word, so a press that crosses the close is told. */
    await db.transaction(async (tx) => {
      const asked = await tx
        .update(agentRuns)
        .set({ control: wanted as RunControl })
        .where(and(eq(agentRuns.id, runId), isNull(agentRuns.endedAt)))
        .returning({ id: agentRuns.id });
      if (asked.length === 0) throw new HttpError(409, "That run is over.");
      await addLog(runId, `${user.name} asked the agent to ${wanted}`, tx);
    });
  }

  await broadcast({
    projectId: context.projectId,
    scope: "board",
    taskId: context.taskId,
    clientId: clientIdOf(req),
  });

  return json({ run: await loadRun(runId) });
});
