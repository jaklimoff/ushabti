import "server-only";
import { cache } from "react";
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  lt,
  notInArray,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { db } from "@/db";
import { activity, agentRunLog, agentRunSteps, agentRuns, tasks, users } from "@/db/schema";
import { logActivityIn } from "./activity";
import { sweepUnready } from "./attachment-rows";
import { readId } from "./api";
import { HttpError } from "./auth";
import { publish } from "./events";
import type { Tx } from "./queries";
import { lostBy, REPORT_LEASE_MS, stoppedAnswering, WAITING_STATUSES } from "./run-state";
import type {
  AgentRunDTO,
  AgentRunDetailDTO,
  AgentRunLogDTO,
  AgentRunRowDTO,
  AgentRunStepDTO,
  RunControl,
  RunStatus,
  RunStepState,
  StoppedRunDTO,
} from "./types";

/** The panel shows the tail of the log. The table keeps everything. */
const LOG_TAIL = 40;

/** One press of "Show earlier lines" reads this many. */
export const LOG_PAGE = 100;

/*
 * The one order of a log, newest first. Lines written in one transaction
 * share `now()`, so the time alone leaves them in no fixed order, and a page
 * cut between two of them would show one twice and lose the other. The id
 * settles a tie the same way on every read.
 */
const LOG_ORDER = [desc(agentRunLog.createdAt), desc(agentRunLog.id)];

/**
 * How many closed runs a task hands out with itself.
 *
 * A history is for reading, not for auditing: twenty rows answer "what
 * happened here lately" and keep the answer to one screen. Older runs are
 * still in the table, and one of them in full is still `GET /api/runs/{id}`.
 */
const PAST_RUNS = 20;

type RunRow = {
  id: string;
  taskId: string;
  goal: string;
  step: string;
  status: string;
  control: string | null;
  startedAt: Date;
  updatedAt: Date;
  beatAt: Date;
  reportDueAt: Date | null;
  endedAt: Date | null;
  agentId: string;
  agentName: string;
  agentColor: string;
  agentEmoji: string | null;
};

const runColumns = {
  id: agentRuns.id,
  taskId: agentRuns.taskId,
  goal: agentRuns.goal,
  step: agentRuns.step,
  status: agentRuns.status,
  control: agentRuns.control,
  startedAt: agentRuns.startedAt,
  updatedAt: agentRuns.updatedAt,
  beatAt: agentRuns.beatAt,
  reportDueAt: agentRuns.reportDueAt,
  endedAt: agentRuns.endedAt,
  agentId: users.id,
  agentName: users.name,
  agentColor: users.color,
  agentEmoji: users.avatarEmoji,
};

/** A run in its own columns. It reads no other table, which is the point. */
function shapeRow(row: RunRow): AgentRunRowDTO {
  return {
    id: row.id,
    taskId: row.taskId,
    goal: row.goal,
    step: row.step,
    status: row.status as RunStatus,
    control: (row.control as RunControl | null) ?? null,
    startedAt: row.startedAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    beatAt: row.beatAt.toISOString(),
    reportDueAt: row.reportDueAt?.toISOString() ?? null,
    endedAt: row.endedAt?.toISOString() ?? null,
    agent: { id: row.agentId, name: row.agentName, color: row.agentColor, emoji: row.agentEmoji },
  };
}

function shape(row: RunRow, steps: AgentRunStepDTO[], lastLog: string | null): AgentRunDTO {
  return {
    ...shapeRow(row),
    stepsTotal: steps.length,
    stepsDone: steps.filter((s) => s.state === "done").length,
    lastLog,
  };
}

/** The moments of a row, as `lostBy` reads them: ISO text, and `endedAt` set. */
export function asMoments(row: {
  updatedAt: Date;
  reportDueAt: Date | null;
  endedAt: Date | null;
}) {
  return {
    updatedAt: row.updatedAt.toISOString(),
    reportDueAt: row.reportDueAt?.toISOString() ?? null,
    endedAt: row.endedAt?.toISOString() ?? null,
  };
}

/**
 * Closes every open run that missed its lease.
 *
 * A killed agent writes nothing, so the board would show its card as work in
 * progress for ever. Silence is the only evidence there is, and this is where
 * the board acts on it. The run ends as `lost`, which is not `failed`: nobody
 * knows what happened, and saying so is the honest answer.
 *
 * It counts reports, not beats. A beat left running by a dead session must
 * never be able to hold a card open.
 *
 * A report may name how long the next one takes, and then the run is judged
 * by that moment instead. It is still a report: an agent wrote it once, about
 * the step it was starting, and its next report takes it away again.
 *
 * A run that waits is left alone. It asked a person something, or handed the
 * task to somebody else, and stopped on purpose, so its silence is the
 * expected answer and not evidence. Take over still ends it at any moment,
 * and the next agent's claim closes a hand-over.
 *
 * It sits on the read path because the board is read far more often than any
 * schedule would fire, and one UPDATE behind an index costs less than a job
 * this project would then have to run, watch and ship.
 */
async function sweepLost(scope: SQL | undefined): Promise<void> {
  const now = new Date();
  const cutoff = new Date(now.getTime() - REPORT_LEASE_MS);
  const due = and(
    isNull(agentRuns.endedAt),
    notInArray(agentRuns.status, WAITING_STATUSES),
    // The two halves of `leaseEndsAt`, asked of the rows.
    or(
      and(isNull(agentRuns.reportDueAt), lt(agentRuns.updatedAt, cutoff)),
      and(isNotNull(agentRuns.reportDueAt), lt(agentRuns.reportDueAt, now)),
    ),
    scope,
  );

  /* Nearly every read finds nothing due, and that read must not pay for a
     transaction. The look is only a hint: the UPDATE below asks the same
     question again inside the transaction, so a run another sweep closed in
     between is not closed twice. */
  const [any] = await db.select({ id: agentRuns.id }).from(agentRuns).where(due).limit(1);
  if (!any) return;

  /* The close, its log line and its feed line commit together. Written one
     after another, a throw or a dead process left a run lost with no feed
     line for good, because the next sweep finds it already closed. */
  const { closed, ring } = await db.transaction(async (tx) => {
    const closed = await tx
      .update(agentRuns)
      .set({ status: "lost", control: null, endedAt: new Date() })
      .where(due)
      .returning({
        id: agentRuns.id,
        projectId: agentRuns.projectId,
        taskId: agentRuns.taskId,
        agentId: agentRuns.agentId,
        // The three moments `lostBy` reads, so the feed line can name who
        // ended the run rather than the sweep saying so twice.
        updatedAt: agentRuns.updatedAt,
        reportDueAt: agentRuns.reportDueAt,
        endedAt: agentRuns.endedAt,
      });
    if (closed.length === 0) return { closed, ring: async () => {} };

    await tx.insert(agentRunLog).values(closed.map((run) => ({ runId: run.id, text: LOST_LINE })));
    const ring = await logActivityIn(
      tx,
      closed.map((run) => ({
        projectId: run.projectId,
        taskId: run.taskId,
        actorId: run.agentId,
        kind: "run",
        data: { action: "lost", by: lostBy(asMoments(run)) },
      })),
    );
    return { closed, ring };
  });

  await ring();
  for (const run of closed) {
    await publish({ projectId: run.projectId, scope: "board", taskId: run.taskId });
  }
}

/** What the run's own log says when the lease closes it. */
const LOST_LINE = "no word from the agent, so the board closed the run";

/**
 * The newest log line of each run, one probe of the log index per run.
 *
 * A `distinct on` over the runs walks every line each of them ever wrote and
 * keeps the first, so a talkative agent made every board read slower as its
 * run went on. A lateral `limit 1` stops at the first line of each run. Lines
 * of one moment are a few, and the small sort that settles them by id is the
 * same order the log pages read. A run with no line yields no row.
 */
export function newestLines(ids: string[]): SQL {
  const list = sql.join(
    ids.map((id) => sql`${id}`),
    sql`, `,
  );
  return sql`
    select r.id as "runId", l.text
    from unnest(array[${list}]::uuid[]) as r(id)
    cross join lateral (
      select ${agentRunLog.text}
      from ${agentRunLog}
      where ${agentRunLog.runId} = r.id
      order by ${sql.join(LOG_ORDER, sql`, `)}
      limit 1
    ) as l`;
}

/**
 * The open runs, with the plan counts and the newest log line of each. A card
 * draws all three; a history row draws none of them and is shaped by `shapeRow`.
 *
 * The newest line is picked per run rather than off one ordered page of the
 * table: one talkative agent can be the whole page, and a row whose last word
 * went missing that way would be a lie the reader cannot see.
 */
async function shapeMany(rows: RunRow[]): Promise<AgentRunDTO[]> {
  if (rows.length === 0) return [];

  const ids = rows.map((r) => r.id);
  const [stepRows, logRows] = await Promise.all([
    db
      .select()
      .from(agentRunSteps)
      .where(inArray(agentRunSteps.runId, ids))
      .orderBy(asc(agentRunSteps.index)),
    db.execute(newestLines(ids)),
  ]);

  const stepsByRun = new Map<string, AgentRunStepDTO[]>();
  for (const s of stepRows) {
    const list = stepsByRun.get(s.runId) ?? [];
    list.push({ id: s.id, text: s.text, state: s.state as RunStepState, index: s.index });
    stepsByRun.set(s.runId, list);
  }

  const newestLog = new Map<string, string>();
  for (const l of logRows.rows as { runId: string; text: string }[]) newestLog.set(l.runId, l.text);

  return rows.map((row) => shape(row, stepsByRun.get(row.id) ?? [], newestLog.get(row.id) ?? null));
}

/**
 * A run on a task somebody can still see.
 *
 * A deleted task keeps its open run — the row is only marked, and a put back
 * has to give the work back with everything else. But nothing draws that run:
 * there is no card, and the lease leaves it open for up to half an hour. Read
 * without this, the board would carry a run nobody can reach and `me` would
 * count it, both saying an agent is busy with a task that is not there.
 *
 * It is an `EXISTS` rather than a join, because the answer wants no column of
 * `tasks` and a join would have to be kept out of `runColumns` by hand.
 *
 * It is exported so a test can read the rule without a database.
 */
export const ON_A_TASK_YOU_CAN_SEE = sql`exists (select 1 from ${tasks} where ${tasks.id} = ${agentRuns.taskId} and ${tasks.deletedAt} is null)`;

/** The lease of every open run in these projects, in one statement. */
export async function sweepLostIn(projectIds: string[]): Promise<void> {
  if (projectIds.length > 0) await sweepLost(inArray(agentRuns.projectId, projectIds));
}

/* Keyed by the ids as words, because `cache` compares its arguments by
   identity and two reads never hand it the same array. */
const sweepKeyed = cache((key: string) => sweepLostIn(key.split(" ")));

/**
 * The lease of every open run in these projects, once in a render. Home's
 * layout and page both read the person's projects, and both would sweep
 * them; Next memoises `cache` for one render, so the second asks nothing.
 * Outside a render it sweeps on every call.
 */
export function sweepLostOnce(projectIds: string[]): Promise<void> {
  if (projectIds.length === 0) return Promise.resolve();
  return sweepKeyed([...projectIds].sort().join(" "));
}

/**
 * The lease of one task's open run. A claim calls it before its transaction,
 * so a client that claims without reading the board first is not refused by
 * a run that is already over.
 */
export async function sweepLostOn(taskId: string): Promise<void> {
  await sweepLost(eq(agentRuns.taskId, taskId));
}

/** Every open run of a project, for the board. */
export async function loadOpenRuns(projectId: string): Promise<AgentRunDTO[]> {
  // Unconfirmed uploads are swept on the same read, for the same reason.
  await Promise.all([sweepLost(eq(agentRuns.projectId, projectId)), sweepUnready({ projectId })]);

  const rows = await db
    .select(runColumns)
    .from(agentRuns)
    .innerJoin(users, eq(users.id, agentRuns.agentId))
    .where(
      and(eq(agentRuns.projectId, projectId), isNull(agentRuns.endedAt), ON_A_TASK_YOU_CAN_SEE),
    )
    .orderBy(asc(agentRuns.startedAt));

  return shapeMany(rows);
}

/**
 * The tasks whose agent stopped answering, for the card's quiet line.
 *
 * It reads after `loadOpenRuns`, whose sweep is what closes a silent run, so
 * a run closed on this very read is already here. The newest run of each task
 * is the only one asked about, and only a lost one can matter, so the read
 * starts from the lost runs and keeps one only when no newer run of its task
 * follows it. It never sorts the whole history. A lost run that survives goes
 * on to the second statement: the newest value a person wrote on that task.
 * An agent is a row in `users` too, so the person is told apart by `kind`.
 */
export async function loadStoppedRuns(projectId: string): Promise<StoppedRunDTO[]> {
  const lost = await db
    .select(runColumns)
    .from(agentRuns)
    .innerJoin(users, eq(users.id, agentRuns.agentId))
    .where(
      and(
        eq(agentRuns.projectId, projectId),
        eq(agentRuns.status, "lost"),
        isNotNull(agentRuns.endedAt),
        ON_A_TASK_YOU_CAN_SEE,
        /* The tables are named by hand: a one-table subquery writes its
           columns bare, and the outer run's would read as the inner one's. */
        sql`not exists (select 1 from ${agentRuns} newer
          where newer.task_id = ${agentRuns}.task_id
            and (newer.started_at > ${agentRuns}.started_at
              or (newer.started_at = ${agentRuns}.started_at and newer.id > ${agentRuns}.id)))`,
      ),
    )
    .orderBy(agentRuns.taskId);
  if (lost.length === 0) return [];

  const wrote = await db
    .select({ taskId: activity.taskId, at: sql<Date | string>`max(${activity.createdAt})` })
    .from(activity)
    .innerJoin(users, eq(users.id, activity.actorId))
    .where(
      and(
        inArray(
          activity.taskId,
          lost.map((row) => row.taskId),
        ),
        eq(activity.kind, "value"),
        eq(users.kind, "human"),
      ),
    )
    .groupBy(activity.taskId);
  const wroteAt = new Map(wrote.map((w) => [w.taskId, new Date(w.at).toISOString()]));

  return lost
    .map(shapeRow)
    .filter((run) => stoppedAnswering(run, wroteAt.get(run.taskId) ?? null))
    .map((run) => ({
      id: run.id,
      taskId: run.taskId,
      agent: run.agent,
      endedAt: run.endedAt ?? run.updatedAt,
    }));
}

/**
 * The runs of one task: the open one in full, and the closed ones behind it.
 *
 * Both halves come out of one sweep and one statement on purpose. A run the
 * lease closes while this read is happening belongs to the history in the
 * same answer; read apart, on two connections, a close committed between them
 * could put a run in both halves or in neither, and the panel would show a
 * task that never ran. Which half a row is in is decided here, off the rows
 * the one statement returned, where nothing can change under it.
 *
 * One task holds one open run — `agent_runs_open_task_key` says so — so the
 * newest `PAST_RUNS + 1` rows always hold `PAST_RUNS` closed ones.
 *
 * The history rows are the run rows and nothing else. The counts and the last
 * log line are two more tables, and a row draws neither of them; the run that
 * a person opens is read whole, one at a time, by `GET /api/runs/{id}`.
 */
export async function loadTaskRuns(taskId: string): Promise<{
  run: AgentRunDetailDTO | null;
  pastRuns: AgentRunRowDTO[];
  pastRunsTotal: number;
}> {
  await Promise.all([sweepLost(eq(agentRuns.taskId, taskId)), sweepUnready({ taskId })]);

  const rows = await db
    .select({
      ...runColumns,
      // A window over the same rows, so the count and the list are one
      // reading and a run closing between two statements cannot split them.
      closed: sql<number>`count(*) filter (where ${agentRuns.endedAt} is not null) over ()`,
    })
    .from(agentRuns)
    .innerJoin(users, eq(users.id, agentRuns.agentId))
    .where(eq(agentRuns.taskId, taskId))
    // Newest first by when the run started, because that is the moment the
    // row prints. Ordered by the end, a long run that finished a minute ago
    // sits above a short one that started after it and the words read out
    // of order. Two runs that started in the same moment fall back to the
    // id, so the list never shuffles between reads.
    .orderBy(desc(agentRuns.startedAt), desc(agentRuns.id))
    .limit(PAST_RUNS + 1);

  const openRow = rows.find((row) => row.endedAt === null) ?? null;
  const closedRows = rows.filter((row) => row.endedAt !== null).slice(0, PAST_RUNS);

  return {
    run: openRow ? await withDetail(openRow) : null,
    pastRuns: closedRows.map(shapeRow),
    pastRunsTotal: Number(rows[0]?.closed ?? 0),
  };
}

/**
 * The closed runs of a task that started before the one named, in the order
 * the history reads. The cursor is a run, not a time: `started_at` keeps
 * microseconds a JavaScript date would round away, so the database compares
 * the pair it holds.
 */
export async function loadPastRunsBefore(
  taskId: string,
  beforeRunId: string,
): Promise<{ runs: AgentRunRowDTO[]; more: boolean }> {
  readId(beforeRunId, "run");
  const [cursor] = await db
    .select({ id: agentRuns.id })
    .from(agentRuns)
    .where(and(eq(agentRuns.id, beforeRunId), eq(agentRuns.taskId, taskId)))
    .limit(1);
  if (!cursor) throw new HttpError(404, "Run not found.");

  const rows = await db
    .select(runColumns)
    .from(agentRuns)
    .innerJoin(users, eq(users.id, agentRuns.agentId))
    .where(
      and(
        eq(agentRuns.taskId, taskId),
        isNotNull(agentRuns.endedAt),
        sql`(${agentRuns.startedAt}, ${agentRuns.id}) < (select started_at, id from agent_runs where id = ${beforeRunId})`,
      ),
    )
    .orderBy(desc(agentRuns.startedAt), desc(agentRuns.id))
    .limit(PAST_RUNS + 1);

  return { runs: rows.slice(0, PAST_RUNS).map(shapeRow), more: rows.length > PAST_RUNS };
}

/**
 * The lines of a run written before the one named, newest first and so the
 * oldest last, as the tail is read. A page never changes once written, so
 * nothing about it is stale.
 */
export async function loadLogBefore(
  runId: string,
  beforeLineId: string,
): Promise<{ lines: AgentRunLogDTO[]; more: boolean }> {
  readId(beforeLineId, "line");
  const [cursor] = await db
    .select({ id: agentRunLog.id })
    .from(agentRunLog)
    .where(and(eq(agentRunLog.id, beforeLineId), eq(agentRunLog.runId, runId)))
    .limit(1);
  if (!cursor) throw new HttpError(404, "Line not found.");

  const rows = await db
    .select()
    .from(agentRunLog)
    .where(
      and(
        eq(agentRunLog.runId, runId),
        sql`(${agentRunLog.createdAt}, ${agentRunLog.id}) < (select created_at, id from agent_run_log where id = ${beforeLineId})`,
      ),
    )
    .orderBy(...LOG_ORDER)
    .limit(LOG_PAGE + 1);

  return { lines: rows.slice(0, LOG_PAGE).map(lineOf), more: rows.length > LOG_PAGE };
}

function lineOf(l: { id: string; text: string; createdAt: Date }): AgentRunLogDTO {
  return { id: l.id, text: l.text, createdAt: l.createdAt.toISOString() };
}

export async function loadRun(runId: string): Promise<AgentRunDetailDTO> {
  const [row] = await db
    .select(runColumns)
    .from(agentRuns)
    .innerJoin(users, eq(users.id, agentRuns.agentId))
    .where(eq(agentRuns.id, runId))
    .limit(1);

  if (!row) throw new HttpError(404, "Run not found.");
  return withDetail(row);
}

async function withDetail(row: RunRow): Promise<AgentRunDetailDTO> {
  const [stepRows, logRows] = await Promise.all([
    db
      .select()
      .from(agentRunSteps)
      .where(eq(agentRunSteps.runId, row.id))
      .orderBy(asc(agentRunSteps.index)),
    db
      .select()
      .from(agentRunLog)
      .where(eq(agentRunLog.runId, row.id))
      .orderBy(...LOG_ORDER)
      .limit(LOG_TAIL + 1),
  ]);

  const steps: AgentRunStepDTO[] = stepRows.map((s) => ({
    id: s.id,
    text: s.text,
    state: s.state as RunStepState,
    index: s.index,
  }));

  const log: AgentRunLogDTO[] = logRows.slice(0, LOG_TAIL).map(lineOf).reverse();
  const logMore = logRows.length > LOG_TAIL;

  return { ...shape(row, steps, log.at(-1)?.text ?? null), steps, log, logMore };
}

/**
 * The project and the open run of a task, or 404.
 *
 * A run on a deleted task answers 404 too, so nothing reads, reports to or
 * steers work on a task nobody can see. The row stays as it is, so a put back
 * gives the run back.
 */
export async function runContext(runId: string) {
  readId(runId, "run");
  const [row] = await db
    .select({
      id: agentRuns.id,
      projectId: agentRuns.projectId,
      taskId: agentRuns.taskId,
      agentId: agentRuns.agentId,
      status: agentRuns.status,
      control: agentRuns.control,
      endedAt: agentRuns.endedAt,
    })
    .from(agentRuns)
    .where(and(eq(agentRuns.id, runId), ON_A_TASK_YOU_CAN_SEE))
    .limit(1);
  if (!row) throw new HttpError(404, "Run not found.");
  return row;
}

export async function replaceSteps(runId: string, texts: string[], tx?: Tx): Promise<void> {
  const on = tx ?? db;
  await on.delete(agentRunSteps).where(eq(agentRunSteps.runId, runId));
  if (texts.length === 0) return;
  await on.insert(agentRunSteps).values(
    texts.map((text, index) => ({
      runId,
      text: text.slice(0, 200),
      state: index === 0 ? "active" : "todo",
      index,
    })),
  );
}

/**
 * The one place that decides what "step 3 of 5" paints: everything before
 * `index` done, `index` active, the rest still to do. An index past the end
 * says the plan is finished, so every step is done. `replaceSteps` starts a
 * new plan on its first step. One statement, so a plan of fifty steps is one
 * write and two reports cannot interleave their steps.
 */
export async function setCurrentStep(runId: string, index: number, tx?: Tx): Promise<void> {
  await (tx ?? db)
    .update(agentRunSteps)
    .set({
      state: sql`case when ${agentRunSteps.index} < ${index} then 'done'
                      when ${agentRunSteps.index} = ${index} then 'active'
                      else 'todo' end`,
    })
    .where(eq(agentRunSteps.runId, runId));
}

export async function addLog(runId: string, text: string, tx?: Tx): Promise<void> {
  await (tx ?? db).insert(agentRunLog).values({ runId, text: text.slice(0, 400) });
}

/**
 * Closes the run that handed this task on, so the next agent may claim it.
 *
 * The update names `ended_at is null` itself and returns the row, so two
 * claims that arrive together cannot both pass: one gets the row and the other
 * gets nothing and is told the task is held. That is the same lock the board
 * already has — the run — and not a second one. It takes the caller's
 * transaction, because closing this run and opening the next one is one act.
 *
 * It ends `done` and not `handed_over`, which loses the word the history row
 * would have read by. The alternative is worse: `isOpen()` answers true for
 * `handed_over`, so a run left in it would let the agent that walked away go
 * on reporting over the agent that now holds the task. A closed word of its
 * own is what this wants, and that is a change to `CLOSED_STATUSES` and every
 * reader of it, not to this line.
 */
export async function closeHandOver(
  tx: Tx,
  taskId: string,
  by: string,
): Promise<{ id: string; agentId: string } | null> {
  const [row] = await tx
    .update(agentRuns)
    .set({ status: "done", control: null, endedAt: new Date(), updatedAt: new Date() })
    .where(
      and(
        eq(agentRuns.taskId, taskId),
        isNull(agentRuns.endedAt),
        eq(agentRuns.status, "handed_over"),
      ),
    )
    .returning({ id: agentRuns.id, agentId: agentRuns.agentId });

  if (!row) return null;
  await addLog(row.id, `${by} picked the task up, so the hand-over is done`, tx);
  return row;
}

/**
 * Closes a run and leaves the task free for the next one. It closes only a run
 * that is still open, so a close that crosses the sweep or the agent's own
 * `done` cannot write over the word that ended it. False when it was over.
 */
export async function closeRun(runId: string, status: RunStatus, tx?: Tx): Promise<boolean> {
  const closed = await (tx ?? db)
    .update(agentRuns)
    .set({ status, control: null, endedAt: new Date(), updatedAt: new Date() })
    .where(and(eq(agentRuns.id, runId), isNull(agentRuns.endedAt)))
    .returning({ id: agentRuns.id });
  return closed.length > 0;
}

/**
 * A beat: the process is alive. It writes one column and no more.
 *
 * It must not touch `updatedAt`, which is the last report and the only thing
 * the lease counts, and it must not write the log. A card that says "writing
 * the tests" has to mean the agent said so. A beat on a run that is over
 * writes nothing.
 */
export async function beat(runId: string): Promise<void> {
  await db
    .update(agentRuns)
    .set({ beatAt: new Date() })
    .where(and(eq(agentRuns.id, runId), isNull(agentRuns.endedAt)));
}
