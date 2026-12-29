import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { db } from "@/db";
import { agentRuns } from "@/db/schema";
import { HttpError } from "@/lib/auth";
import { agentOnly, body, broadcast, clientIdOf, guard, json, optionalStr, route } from "@/lib/api";
import { logActivityIn, type ActivityEntry, type Ring } from "@/lib/activity";
import {
  addLog,
  asMoments,
  beat,
  loadLogBefore,
  loadRun,
  replaceSteps,
  runContext,
  setCurrentStep,
} from "@/lib/runs";
import { lockTasks } from "@/lib/task-locks";
import { readSaid } from "@/lib/run-said";
import { CLOSED_STATUSES, RUN_STATUSES, type RunReportDTO, type RunStatus } from "@/lib/types";
import {
  isOpen,
  LOST_ON_WAITING,
  lostBy,
  mayReportLost,
  obeys,
  reportForMs,
} from "@/lib/run-state";

type Ctx = { params: Promise<{ runId: string }> };

const OVER = "That run is over.";

/** The words an agent may send. Only a person takes a task over. */
const REPORTED_STATUSES: RunStatus[] = RUN_STATUSES.filter((status) => status !== "taken_over");

/** The statuses a `lost` may close, as `mayReportLost` says, for the SQL. */
const LOST_MAY_CLOSE: RunStatus[] = RUN_STATUSES.filter(mayReportLost);

/**
 * The run with the tail of its log, or with `?before=<line id>` the hundred
 * lines older than that one. Reading is for everybody on the project, an
 * agent included, as the board is.
 */
export const GET = route<Ctx>(async (req, ctx) => {
  const { runId } = await ctx.params;
  const context = await runContext(runId);
  await guard(context.projectId);
  const before = new URL(req.url).searchParams.get("before");
  if (before !== null) return json(await loadLogBefore(runId, before));
  return json({ run: await loadRun(runId) });
});

/**
 * The one call an agent makes while it works. It reports the step it is on,
 * and it reads back the control word a person set, so a Pause or a Stop from
 * the board reaches it without a second request.
 *
 * `{ beat: true }` is the other thing it carries, and it is a different kind
 * of thing: not "here is what I did" but "I am still here".
 */
export const PATCH = route<Ctx>(async (req, ctx) => {
  const { runId } = await ctx.params;
  const context = await runContext(runId);
  const { user } = await guard(context.projectId);
  agentOnly(user);
  if (context.agentId !== user.id) throw new HttpError(403, "That run belongs to another agent.");
  if (!isOpen(context.status as RunStatus)) throw new HttpError(409, OVER);

  const input = await body<{
    goal?: string;
    step?: string;
    stepIndex?: number;
    steps?: unknown;
    log?: string;
    status?: string;
    beat?: boolean;
    reportFor?: number;
  }>(req);

  /*
   * A beat is not a report. It says the process is alive, and the board is
   * allowed to say only that: no step, no log, and above all no `updatedAt`,
   * which is the field the lease counts. A timer that could write progress
   * would keep a dead agent's card looking busy for ever.
   *
   * It still broadcasts, because "silent" is a word the board paints from
   * this column, and an open board has to be able to take it back.
   */
  if (input.beat === true) {
    await beat(runId);
    await broadcast({
      projectId: context.projectId,
      scope: "board",
      taskId: context.taskId,
      clientId: clientIdOf(req),
    });
    const beating = await loadRun(runId);
    return json({ run: beating, control: beating.control });
  }

  /*
   * An ordinary report is due again in the ordinary time, so it clears the
   * deadline the last one may have named. A report that names one stretches
   * the lease once, for the step it is starting and no longer.
   */
  /* The database's clock, read under the task's row: the moment that says
     which comments this report hands over, as `readSaid` explains. */
  const patch: Record<string, unknown> = {
    updatedAt: sql`clock_timestamp()`,
    beatAt: new Date(),
    reportDueAt: null,
  };

  if (input.reportFor !== undefined) {
    const minutes = input.reportFor;
    if (typeof minutes !== "number" || !Number.isFinite(minutes) || minutes <= 0) {
      throw new HttpError(400, "reportFor is a number of minutes above zero.");
    }
    patch.reportDueAt = new Date(Date.now() + reportForMs(minutes));
  }

  const goal = optionalStr(input.goal, "Goal", 200);
  const step = optionalStr(input.step, "Step", 200);
  if (goal !== undefined) patch.goal = goal.trim();
  if (step !== undefined) patch.step = step.trim();

  let status: RunStatus | undefined;
  if (input.status !== undefined) {
    if (input.status === "taken_over") {
      throw new HttpError(400, "Only a person takes a task over.");
    }
    if (!REPORTED_STATUSES.includes(input.status as RunStatus)) {
      throw new HttpError(400, `Status must be one of: ${REPORTED_STATUSES.join(", ")}.`);
    }
    status = input.status as RunStatus;
    /* A run that waits stopped on purpose, so nothing about it is lost. The
       heartbeat that dies with the session reports `lost` a moment after the
       hand-over, and this is the door that keeps that beat from closing a
       card somebody else now holds. */
    if (status === "lost" && !mayReportLost(context.status as RunStatus)) {
      throw new HttpError(409, LOST_ON_WAITING);
    }
    /* A hand-over says who has the task now, and the card draws that name. A
       hand-over to nobody would read as an idle card, which is what handing
       over exists to stop, so the door refuses it rather than inventing one. */
    if (status === "handed_over" && !step?.trim()) {
      throw new HttpError(400, "A hand-over says who has the task now. Send it as step.");
    }
    patch.status = status;
    /* A run that begins to wait has asked a new question, and the clock of
       its one email starts here. A second `waiting` report while it waits
       is the same question, so it moves nothing. */
    if (status === "waiting" && context.status !== "waiting") {
      patch.askedAt = new Date();
      patch.askMailedAt = null;
    }
  }

  /* The agent obeyed, so the request from the board is spent. Only the word
     it obeyed: a Stop a person wrote after this report read the run is still
     owed, so the row clears it only while it holds what was read. */
  const control = context.control ?? null;
  if (status && control && obeys(control, status)) {
    patch.control = sql`case when ${agentRuns.control} = ${control} then null else ${agentRuns.control} end`;
  }

  if (status && CLOSED_STATUSES.includes(status)) patch.endedAt = new Date();

  // Read the whole report before anything is written, so a 400 writes nothing.
  let texts: string[] | undefined;
  if (Array.isArray(input.steps)) {
    texts = input.steps.filter((s): s is string => typeof s === "string" && s.trim().length > 0);
    if (texts.length > 50) throw new HttpError(400, "A plan has at most 50 steps.");
  }
  const stepIndex = input.stepIndex;
  /* A plan holds at most 50 steps, and an index one past the last marks them
     all done, so 50 is the most an index can mean. Past it, a number such as
     1e12 reached Postgres as a value no integer holds. */
  if (
    typeof stepIndex === "number" &&
    (!Number.isInteger(stepIndex) || stepIndex < 0 || stepIndex > 50)
  ) {
    throw new HttpError(400, "stepIndex must be a whole number from 0 to 50.");
  }
  const line = optionalStr(input.log, "Log", 400)?.trim() || step?.trim();

  /*
   * One report is one transaction, and it writes only a run that is still
   * open. The check above read the run a moment ago; a Take over or the
   * lease can close it in between, and a report that wrote anyway would
   * leave a row both ended and running, which `isOpen` would then accept.
   */
  const { rings, said } = await db.transaction(async (tx) => {
    /* The task's row first, then the run's, as the comment route takes it.
       What people wrote since the last report is read before this report
       moves that moment, and is given only if the report commits. */
    await lockTasks(tx, [context.taskId]);
    const said = await readSaid(tx, runId, context.taskId);

    /* The door above read the status a moment ago, and a hand-over can
       commit in between. So a `lost` asks the same question again in the
       statement that writes it, or it would overwrite that hand-over. */
    const [written] = await tx
      .update(agentRuns)
      .set(patch)
      .where(
        and(
          eq(agentRuns.id, runId),
          isNull(agentRuns.endedAt),
          status === "lost" ? inArray(agentRuns.status, LOST_MAY_CLOSE) : undefined,
        ),
      )
      .returning({
        updatedAt: agentRuns.updatedAt,
        reportDueAt: agentRuns.reportDueAt,
        endedAt: agentRuns.endedAt,
        step: agentRuns.step,
      });
    if (!written) {
      if (status === "lost") {
        const [now] = await tx
          .select({ status: agentRuns.status, endedAt: agentRuns.endedAt })
          .from(agentRuns)
          .where(eq(agentRuns.id, runId));
        if (now && !now.endedAt && !mayReportLost(now.status as RunStatus)) {
          throw new HttpError(409, LOST_ON_WAITING);
        }
      }
      throw new HttpError(409, OVER);
    }
    if (texts) await replaceSteps(runId, texts, tx);
    if (typeof stepIndex === "number") await setCurrentStep(runId, stepIndex, tx);
    if (line) await addLog(runId, line, tx);

    /* The lines go last, after every write that can wait on a lock, so a
       line never commits behind a watcher's cursor and never outlives a
       report that rolled back. */
    const rings: Ring[] = [];
    const runLine = async (data: ActivityEntry["data"]) => {
      const entry = { projectId: context.projectId, taskId: context.taskId, actorId: user.id };
      rings.push(await logActivityIn(tx, [{ ...entry, kind: "run", data }]));
    };
    if (status && CLOSED_STATUSES.includes(status)) {
      /* `lost` is one word for two endings, and the feed says which. The
         sweep asks the same function of the row it closed, so the board's
         lease and an agent's goodbye never read the same. */
      await runLine(
        status === "lost" ? { action: status, by: lostBy(asMoments(written)) } : { action: status },
      );
    }

    /* A run that begins to wait has asked somebody a question. The line is
       what the Inbox points at for whoever the ask is for. */
    if (status === "waiting" && context.status !== "waiting") {
      /* The question rides on the line, so the Inbox can still quote it
         once the run has moved on to another step. */
      await runLine({ action: "waiting", question: written.step });
    }

    /* A hand-over is not a close, but it is the end of this agent's session
       and the feed is the record. The name goes in the line, so a reader
       learns who has the task without asking for the run. */
    if (status === "handed_over") {
      await runLine({ action: "handed_over", to: (step ?? "").trim() });
    }
    return { rings, said };
  });

  for (const ring of rings) await ring();

  // The run as it now stands, which is the answer.
  const run = await loadRun(runId);

  await broadcast({
    projectId: context.projectId,
    scope: "board",
    taskId: context.taskId,
    clientId: clientIdOf(req),
  });

  /* The control word and what people wrote are the answer to the report,
     not fields of the run. */
  const answer: RunReportDTO = { run, control: run.control, ...said };
  return json(answer);
});
