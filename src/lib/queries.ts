import "server-only";
import { byPos, byPosDown } from "@/lib/order";
import { pickProjectColor } from "@/lib/colors";
import {
  and,
  asc,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  ne,
  or,
  sql,
  type SQLWrapper,
} from "drizzle-orm";
import { db } from "@/db";
import {
  activity,
  agentRuns,
  attachments,
  agentTokens,
  checklistItems,
  comments,
  personalTokens,
  projectInvites,
  projectMembers,
  projects,
  properties,
  propertyOptions,
  taskFollowers,
  taskLinks,
  taskValues,
  tasks,
  users,
  viewLenses,
  views,
} from "@/db/schema";
import { readId } from "./api";
import { agentMay, type AgentActs } from "./roles";
import { listReady, removeObjects, toAttachmentDTO } from "./attachment-rows";
import { attachmentsOn } from "./attachments";
import { HttpError } from "./auth";
import { inviteIsLive } from "./invite-link";
import { mainBoardGroupById, ownCardView, PREVIEW_COUNT, readCardView } from "./card-view";
import { readRowRanks } from "./row-order";
import { lockTasks } from "./task-locks";
import { goesAt, sweepCutoff } from "./deleted";
import { DEFAULT_PROPERTIES, DEFAULT_VIEWS, defaultViewConfig } from "./defaults";
import { HANDED, readFilters, WAITS, type TaskName } from "./filters";
import { readNested, readStartFolded } from "./fold";
import { readTimelineDates } from "./timeline";
import { readTimeZone, todayIn } from "./day";
import {
  BLOCKS,
  countParts,
  isOver,
  PARENT,
  partsOf,
  readDoneWhen,
  type DoneWhen,
  type LinkEdge,
} from "./links";
import { readProgressBy } from "./progress";
import { readDefaults, readTypeBy, readWhens } from "./when";
import { readReleaseBy } from "./releases";
import { isRelease } from "./changelog";
import { readSprintBy } from "./sprints";
import { readLensSort, readSort } from "./sort";
import { readLensWidths } from "./list-view";
import { readLensBoardWidth } from "./board-width";
import { isId } from "./ids";
import {
  MORE,
  RANK_CAP,
  rankAfter,
  rankSequence,
  rebalanceTail,
  TAIL_READ,
  type Rebalance,
} from "./rank";
import {
  loadOpenRuns,
  loadStoppedRuns,
  loadTaskRuns,
  ON_A_TASK_YOU_CAN_SEE,
  sweepLostOnce,
} from "./runs";
import {
  agentsAtWork,
  agentsNamed,
  headingOf,
  isQuiet,
  mainColumns,
  PULSE_DAYS,
  pulseDays,
  type AgentAtWork,
  type LastChange,
  type ProjectPulse,
  type PulseBoard,
} from "./pulse";
import type { ChartBoard, ChartDay } from "./charts";
import { kickAskMail } from "./ask-sender";
import { joinProject } from "./membership";
import { writeSetupFrom } from "./setup-write";
import { kickSender } from "./webhooks";
import { readOptionIcon } from "./option-icons";
import { readFileRetention } from "./file-retention";
import { GROUPABLE_TYPES, isSelect, PROPERTY_TYPES, VIEW_KINDS } from "./types";
import type {
  PropertyOptionDTO,
  ActivityDTO,
  ActivityFeedEntryDTO,
  ArchivedTaskDTO,
  BoardAnswer,
  BoardData,
  CardView,
  ChecklistItemDTO,
  CommentDTO,
  DeletedTaskDTO,
  MemberDTO,
  PropertyDTO,
  PropertyType,
  RunStatus,
  TaskDTO,
  TaskDetailDTO,
  TaskLinkDTO,
  TaskValue,
  ViewDTO,
  ViewKind,
} from "./types";

/* ------------------------------------------------------------------ */
/* Serialising the writes that compute a rank                          */
/* ------------------------------------------------------------------ */

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Says that somebody did something to these tasks. A write that changes a row
 * of `tasks` itself sets `updatedAt` in the same statement instead. Nothing
 * else bumps it: not a run report, not a beat, not a rank, and not a value a
 * change of the board's shape rewrote, because none of those is somebody
 * touching the task.
 */
export async function touchTasks(taskIds: string[], tx: Tx | typeof db = db): Promise<void> {
  const ids = [...new Set(taskIds)];
  if (!ids.length) return;
  await tx.update(tasks).set({ updatedAt: new Date() }).where(inArray(tasks.id, ids));
}

/** What a project is called, for a sentence addressed to somebody outside the board. */
export async function projectName(projectId: string): Promise<string> {
  const [project] = await db
    .select({ name: projects.name })
    .from(projects)
    .where(eq(projects.id, projectId))
    .limit(1);
  return project?.name ?? "Ushabti";
}

/**
 * Anything that reads its neighbours and then writes a rank has to do both
 * inside one transaction, or two writes at the same moment read the same
 * neighbour and produce the same rank. Locking the project row is enough:
 * every ordered list in the app belongs to exactly one project. The lock is
 * the no-key kind: it still queues every other locker of the row, and lets
 * other writes check their foreign keys against it without waiting.
 */
export async function withProjectLock<T>(
  projectId: string,
  work: (tx: Tx) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`select 1 from ${projects} where ${projects.id} = ${projectId} for no key update`,
    );
    return work(tx);
  });
}

/**
 * The lock of several projects in one transaction. They are taken in the
 * order of their ids, so two writes over the same projects wait for each
 * other instead of each holding the lock the other needs.
 */
export async function withProjectLocks<T>(
  projectIds: string[],
  work: (tx: Tx) => Promise<T>,
): Promise<T> {
  const ids = [...new Set(projectIds)].sort();
  return db.transaction(async (tx) => {
    for (const id of ids) {
      await tx.execute(
        sql`select 1 from ${projects} where ${projects.id} = ${id} for no key update`,
      );
    }
    return work(tx);
  });
}

/** A task as the rank order sees it: the rank, and the number that breaks a tie. */
export type Ranked = { id: string; position: string; number: number };

const ranked = { id: tasks.id, position: tasks.position, number: tasks.number };

/**
 * One task of a project where the rank order puts it, or undefined when the
 * project has no such task. `without` is the task being moved, which has no
 * place of its own while it is carried. An id that is not one names no task,
 * as an id of another project does, so it is never sent to the database.
 */
export async function rankedTask(
  tx: Tx,
  projectId: string,
  taskId: unknown,
  without?: string,
): Promise<Ranked | undefined> {
  if (!isId(taskId) || taskId === without) return undefined;
  const [row] = await tx
    .select(ranked)
    .from(tasks)
    .where(and(eq(tasks.projectId, projectId), eq(tasks.id, taskId)))
    .limit(1);
  return row;
}

/**
 * The task next to `from` in the rank order of the whole project, archived
 * and deleted rows too, because a rank is worked out among all of them. With
 * no `from` it is the first task, or the last one going up.
 *
 * It reads one row from `tasks_project_position_idx`, which holds the ranks
 * in the order this asks for. A create and a move used to read every task of
 * the project under the lock to find the one or two around the place.
 */
export async function rankNeighbour(
  tx: Tx,
  projectId: string,
  from: Ranked | null,
  way: "up" | "down",
  without?: string,
): Promise<Ranked | undefined> {
  const [row] = await neighbourRead(tx, projectId, from, way, without);
  return row;
}

/** The read `rankNeighbour` makes, apart so a test can ask for its plan. */
export function neighbourRead(
  q: Tx | typeof db,
  projectId: string,
  from: Ranked | null,
  way: "up" | "down",
  without?: string,
) {
  const past = !from
    ? undefined
    : way === "down"
      ? sql`(${tasks.position} collate "C", ${tasks.number}) > (${from.position}::text, ${from.number}::int)`
      : sql`(${tasks.position} collate "C", ${tasks.number}) < (${from.position}::text, ${from.number}::int)`;
  return q
    .select(ranked)
    .from(tasks)
    .where(and(eq(tasks.projectId, projectId), without ? ne(tasks.id, without) : undefined, past))
    .orderBy(
      ...(way === "down"
        ? [byPos(tasks.position), asc(tasks.number)]
        : [byPosDown(tasks.position), desc(tasks.number)]),
    )
    .limit(1);
}

/**
 * Put the end of a task list back where there is room, and answer with the
 * rank for the task going on it.
 *
 * It reads the last task first, and that is the whole read until the end has
 * run out of room, about once in 150 appends. Then it reads the end of the
 * list, twice as far each time `rebalanceTail` asks for more, and the
 * rewritten rows go in one statement, because the point of the rewrite is
 * that it costs one write however many rows it touches. It leaves
 * `updated_at` alone: nothing moved, and a rank is not something a person
 * said. `without` is the task being moved, which is not part of the list.
 *
 * `rewrote` says a rewrite happened. The tab that asked holds the old ranks of
 * the rows it did not ask about, so it has to be told to read the board again
 * with everybody else.
 */
export async function rankOnTheEnd(
  tx: Tx,
  projectId: string,
  without?: string,
): Promise<{ position: string; rewrote: boolean }> {
  const tail = async (limit: number) =>
    (
      await tx
        .select({ id: tasks.id, position: tasks.position })
        .from(tasks)
        .where(and(eq(tasks.projectId, projectId), without ? ne(tasks.id, without) : undefined))
        .orderBy(byPosDown(tasks.position), desc(tasks.number))
        .limit(limit)
    ).reverse();

  const [last] = await tail(1);
  const next = rankAfter(last?.position ?? null);
  if (next.length < RANK_CAP) return { position: next, rewrote: false };

  let ordered: { id: string; position: string }[] = [];
  let plan: Rebalance | null | typeof MORE = MORE;
  for (let limit = TAIL_READ; plan === MORE; limit *= 2) {
    ordered = await tail(limit);
    plan = rebalanceTail(
      ordered.map((t) => t.position),
      ordered.length === limit,
    );
  }
  if (!plan) return { position: next, rewrote: false };

  /* The rows travel as one parameter and not two per row: a list long enough
     to mend a whole board would pass what one statement may carry. The project
     is named as well as the id, because the ids come from a JSON parameter and
     a rank belongs to the one list it was worked out in. */
  const ranks = plan.ranks;
  const rows = ordered.slice(plan.from).map((row, i) => ({ id: row.id, position: ranks[i] }));
  /* The rows are locked by id before the rewrite, as every write over several
     tasks locks them: the update would take them in whatever order it met
     them, and a bulk edit holding some of them could meet it the other way. */
  await lockTasks(
    tx,
    rows.map((r) => r.id),
  );
  await tx.execute(sql`
    update ${tasks} set position = fresh.position
    from json_to_recordset(${JSON.stringify(rows)}::json) as fresh(id uuid, position text)
    where ${tasks.id} = fresh.id and ${tasks.projectId} = ${projectId}
  `);
  return { position: plan.next, rewrote: true };
}

/* ------------------------------------------------------------------ */
/* Projects                                                            */
/* ------------------------------------------------------------------ */

/**
 * The live tasks whose open run has this status, on a task neither archived
 * nor deleted. With `WAITS` it is the "for you" number, the questions, as the
 * top bar counts them; with `HANDED` it is the hand-overs, which Home and the
 * sidebar name apart because nothing can tell whom one waits for.
 * `waitingCount()` gives the same two numbers for the open
 * project. One task holds one open run, so a plain count is a count of tasks.
 * It is a subquery on the project row, so a list of projects is still one query.
 */
function openRunsIn(status: typeof WAITS | typeof HANDED) {
  return sql<number>`(select count(*)::int from ${agentRuns} r join ${tasks} t on t.id = r.task_id where r.project_id = ${projects}.id and r.ended_at is null and r.status = ${status} and t.archived_at is null and t.deleted_at is null)`;
}

const waitingIn = () => openRunsIn(WAITS);
const handedIn = () => openRunsIn(HANDED);

/** The one project an agent token opens, with its questions counted. */
export async function agentProject(projectId: string) {
  const [project] = await db
    .select({ id: projects.id, name: projects.name, key: projects.key, waiting: waitingIn() })
    .from(projects)
    .where(eq(projects.id, projectId))
    .limit(1);
  return project;
}

export async function listProjects(userId: string) {
  return (
    db
      .select({
        id: projects.id,
        name: projects.name,
        key: projects.key,
        color: projects.color,
        ownerId: projects.ownerId,
        role: projectMembers.role,
        createdAt: projects.createdAt,
        waiting: waitingIn(),
        handedOver: handedIn(),
      })
      .from(projectMembers)
      .innerJoin(projects, eq(projects.id, projectMembers.projectId))
      .where(eq(projectMembers.userId, userId))
      /* The one order of a person's projects, which they set by dragging on
       Home. No screen sorts them again. */
      .orderBy(byPos(projectMembers.position), desc(projectMembers.createdAt))
  );
}

/**
 * The projects with how each is going, for the project list.
 *
 * Each pulse is read through the board's own readers — `mainColumns`,
 * `headingOf`, `agentsAtWork` — so the card and the board cannot disagree
 * about a count. What they read comes from `pulseBoards`, which reads the
 * part of every board they need in a fixed number of statements, however
 * many projects there are. No board is loaded.
 */
export async function listProjectsWithPulse(
  userId: string,
  given?: Awaited<ReturnType<typeof listProjects>>,
  /* Home charts read the same parts, so it can hand in the ones it read. */
  parts?: Map<string, PulseBoard>,
) {
  const rows = given ?? (await listProjects(userId));
  const ids = rows.map((r) => r.id);
  const now = Date.now();
  const [boards, last, recent] = await Promise.all([
    parts ?? pulseBoards(ids, userId),
    lastChanges(ids),
    activityDays(ids),
  ]);
  return rows.flatMap((row) => {
    const board = boards.get(row.id);
    // A project deleted between the two reads is gone from Home too.
    if (!board) return [];
    const main = board.views.find((v) => v.isDefault) ?? board.views[0];
    const said = last.get(row.id) ?? null;
    const pulse: ProjectPulse = {
      viewId: main?.id ?? null,
      startFolded: main?.startFolded ?? [],
      columns: mainColumns(board, userId),
      agents: agentsAtWork(board.runs, now),
      last: said,
      heading: headingOf(board, said),
      people: board.members.map((m) => ({
        id: m.id,
        name: m.name,
        kind: m.kind,
        color: m.color,
      })),
      quiet: isQuiet(said, now),
      days: pulseDays(recent.get(row.id) ?? [], board.today),
    };
    return [{ ...row, pulse }];
  });
}

/**
 * What the pulse reads of each of these boards, by project, as `loadProject`
 * reads it: the same rows, put through the same readers, so a view, a
 * property, a filter and a run mean here what they mean on the board. It
 * leaves out what no pulse reads: a task's title, description and counts,
 * the archived tasks, the invites, the card view, the stopped runs.
 *
 * It costs one statement per table for every project together, and one more
 * for the people who left, once the grouping properties are known.
 * `viewerId` is the person on Home, so each view carries their lens.
 */
export function pulseBoards(
  projectIds: string[],
  viewerId: string,
): Promise<Map<string, PulseBoard>> {
  return readParts(projectIds, viewerId, []).then((read) => read.pulse);
}

/**
 * What a list on Home reads of each of these boards, by project: the live
 * tasks with their words and values, the open runs and the project's shape,
 * read as `pulseBoards` reads them and through the same readers, so a list
 * on Home shows what its own page shows. It leaves out the views, the
 * invites and the stopped runs. The archived tasks come only as the keys a
 * chip may name, and the people who left of every person property, as the
 * board names them.
 *
 * A fixed number of statements, however many projects there are.
 */
export function listBoards(projectIds: string[]): Promise<Map<string, ListBoard>> {
  return readParts(projectIds, null, projectIds).then((read) => read.lists);
}

/**
 * Everything Home draws, in one read: the pulse of every project, and the
 * list's part of each project a list names. A project's live tasks, values
 * and links are read once for the pulse, the charts and the lists together;
 * the titles and the archived keys only for `listed`, as `listBoards` reads
 * them. `pulse` holds every project as `pulseBoards` reads it, and `lists`
 * the listed ones as `listBoards` would, plus their views. The two share
 * their rows and differ only in who left: a list names anybody a person
 * property holds, a pulse only who its columns follow.
 */
export function homeBoards(
  projectIds: string[],
  viewerId: string,
  listed: string[],
): Promise<HomeBoards> {
  const here = new Set(projectIds);
  return readParts(
    projectIds,
    viewerId,
    listed.filter((id) => here.has(id)),
  );
}

/** A board as a list on Home reads it. */
export type ListBoard = Omit<PulseBoard, "project"> & {
  project: PulseBoard["project"] & { color: string };
  archived: TaskName[];
};

/**
 * `viewerId` null reads no view: only a list asks that way. `listed` are the
 * projects a list draws, which also read their titles, their archived keys
 * and the people who left of every person property.
 */
export type HomeBoards = { pulse: Map<string, PulseBoard>; lists: Map<string, ListBoard> };

async function readParts(
  projectIds: string[],
  viewerId: string | null,
  listed: string[],
): Promise<HomeBoards> {
  const out = { pulse: new Map<string, PulseBoard>(), lists: new Map<string, ListBoard>() };
  if (projectIds.length === 0) return out;
  const forList = new Set(listed);
  const anyListed = forList.size > 0;
  const noViews = viewerId === null;
  const live = and(
    inArray(tasks.projectId, projectIds),
    isNull(tasks.archivedAt),
    isNull(tasks.deletedAt),
  );

  /* The board sweeps before it reads its runs, so this does too. */
  const runs = sweepLostOnce(projectIds).then(() =>
    db
      .select({
        projectId: agentRuns.projectId,
        taskId: agentRuns.taskId,
        status: agentRuns.status,
        updatedAt: agentRuns.updatedAt,
        beatAt: agentRuns.beatAt,
        agentId: users.id,
        agentName: users.name,
        agentColor: users.color,
        agentEmoji: users.avatarEmoji,
      })
      .from(agentRuns)
      .innerJoin(users, eq(users.id, agentRuns.agentId))
      .where(
        and(
          inArray(agentRuns.projectId, projectIds),
          isNull(agentRuns.endedAt),
          ON_A_TASK_YOU_CAN_SEE,
        ),
      )
      .orderBy(asc(agentRuns.startedAt)),
  );

  /* A chip names a task by its key, and the task may be archived. Only the
     key is read, never the words, so this stays small however long the
     archive is. */
  const archived = anyListed
    ? db
        .select({
          id: tasks.id,
          projectId: tasks.projectId,
          number: tasks.number,
          archivedAt: tasks.archivedAt,
        })
        .from(tasks)
        .where(
          and(
            inArray(tasks.projectId, listed),
            isNotNull(tasks.archivedAt),
            isNull(tasks.deletedAt),
          ),
        )
    : [];

  const [
    projectRows,
    propRows,
    optRows,
    viewRows,
    lensRows,
    memberRows,
    taskRows,
    valueRows,
    blockRows,
    runRows,
    archivedRows,
  ] = await Promise.all([
    db.select().from(projects).where(inArray(projects.id, projectIds)),
    db
      .select()
      .from(properties)
      .where(inArray(properties.projectId, projectIds))
      .orderBy(byPos(properties.position)),
    db
      .select(optionColumns)
      .from(propertyOptions)
      .innerJoin(properties, eq(properties.id, propertyOptions.propertyId))
      .where(inArray(properties.projectId, projectIds))
      .orderBy(byPos(propertyOptions.position)),
    /* A list reads no view. */
    noViews
      ? []
      : db
          .select()
          .from(views)
          .where(inArray(views.projectId, projectIds))
          .orderBy(byPos(views.position)),
    noViews
      ? []
      : db
          .select({ viewId: viewLenses.viewId, filters: viewLenses.filters })
          .from(viewLenses)
          .innerJoin(views, eq(views.id, viewLenses.viewId))
          .where(and(eq(viewLenses.userId, viewerId), inArray(views.projectId, projectIds))),
    db
      .select({
        projectId: projectMembers.projectId,
        id: users.id,
        name: users.name,
        email: users.email,
        color: users.color,
        emoji: users.avatarEmoji,
        kind: users.kind,
        role: projectMembers.role,
      })
      .from(projectMembers)
      .innerJoin(users, eq(users.id, projectMembers.userId))
      .where(inArray(projectMembers.projectId, projectIds))
      .orderBy(asc(users.name)),
    db
      .select({
        id: tasks.id,
        projectId: tasks.projectId,
        number: tasks.number,
        /* A pulse draws no title, so only a listed project reads one. */
        title: !anyListed
          ? sql<string>`''`
          : forList.size === projectIds.length
            ? tasks.title
            : sql<string>`case when ${inArray(tasks.projectId, listed)} then ${tasks.title} else '' end`,
        position: tasks.position,
        createdAt: tasks.createdAt,
        updatedAt: tasks.updatedAt,
      })
      .from(tasks)
      .where(live)
      .orderBy(byPos(tasks.position), asc(tasks.number)),
    db
      .select({
        taskId: taskValues.taskId,
        propertyId: taskValues.propertyId,
        value: taskValues.value,
      })
      .from(taskValues)
      .innerJoin(tasks, eq(tasks.id, taskValues.taskId))
      .where(live),
    /* What a live task waits on, as the board's `waitingLinks` reads it. A
       blocker that is archived is over and one that is deleted counts not
       at all, so only a live blocker can matter, and `isOver` below decides.
       The parent of a live task comes in the same statement, because a
       Parent rule reads it; a parent that was deleted still counts, as on
       the board. */
    db
      .select({ fromId: taskLinks.fromId, toId: taskLinks.toId, kind: taskLinks.kind })
      .from(taskLinks)
      .innerJoin(tasks, eq(tasks.id, taskLinks.toId))
      .where(and(live, inArray(taskLinks.kind, [BLOCKS, PARENT]))),
    runs,
    archived,
  ]);
  const valuesByTask = new Map<string, Record<string, TaskValue>>();
  for (const v of valueRows) {
    const bag = valuesByTask.get(v.taskId) ?? {};
    bag[v.propertyId] = v.value as TaskValue;
    valuesByTask.set(v.taskId, bag);
  }
  /* One level deep, so a part has one parent row at most. */
  const parentOf = new Map(
    blockRows.filter((l) => l.kind === PARENT).map((l) => [l.toId, l.fromId]),
  );
  const lenses = new Map(lensRows.map((r) => [r.viewId, r.filters]));
  const inProject = <T extends { projectId: string }>(list: T[], id: string) =>
    list.filter((r) => r.projectId === id);

  /* The people who left are only ever drawn as a column of the main board,
     so only its person property is asked about. */
  const projectOf = new Map(propRows.map((p) => [p.id, p.projectId]));
  const optionsIn = new Map<string, typeof optRows>();
  for (const o of optRows) {
    const at = projectOf.get(o.propertyId);
    if (at === undefined) continue;
    const list = optionsIn.get(at);
    if (list) list.push(o);
    else optionsIn.set(at, [o]);
  }
  const shaped = projectRows.map((row) => {
    const propertyList = readDefaults(
      withOptions(inProject(propRows, row.id), optionsIn.get(row.id) ?? []),
      row.typeBy,
    );
    const viewList = inProject(viewRows, row.id).map((v) =>
      toViewDTO(v, propertyList, lenses.get(v.id)),
    );
    return { row, propertyList, viewList };
  });
  /* A pulse names who left only in the person property its columns follow;
     a list's chip may name anybody a person property holds, as the board
     does, so a list asks about every one. One read answers both. */
  const pulseGroups = new Set(
    shaped.flatMap(({ propertyList, viewList }) => {
      if (noViews) return [];
      const main = viewList.find((v) => v.isDefault) ?? viewList[0];
      const by = main?.kind === "board" ? propertyList.find((p) => p.id === main.groupById) : null;
      return by?.type === "person" ? [by.id] : [];
    }),
  );
  const listGroups = new Set(
    shaped.flatMap(({ row, propertyList }) =>
      forList.has(row.id) ? propertyList.filter((p) => p.type === "person").map((p) => p.id) : [],
    ),
  );
  const asked = [...new Set([...pulseGroups, ...listGroups])];
  const formerRead = asked.length ? await formerOf(asked) : [];
  /* A person named in two properties comes once, in the order of names. */
  const formerIn = (groups: Set<string>, projectId: string) => {
    const seen = new Set<string>();
    return formerRead.flatMap(({ projectId: at, propertyId, ...f }) => {
      if (at !== projectId || !groups.has(propertyId) || seen.has(f.id)) return [];
      seen.add(f.id);
      return [{ ...f, kind: f.kind === "agent" ? ("agent" as const) : ("human" as const) }];
    });
  };

  for (const { row, propertyList, viewList } of shaped) {
    const doneWhen = readDoneWhen(row.doneWhen, propertyList);
    const timeZone = readTimeZone(row.timeZone);
    const here = inProject(taskRows, row.id);
    /* Over is read as the board reads it; a blocker on another board is not
       on this one's list, so it counts not at all, as there. */
    const blockers = new Map(
      here.map((t) => [
        t.id,
        {
          number: t.number,
          over: isOver({ archivedAt: null, values: valuesByTask.get(t.id) ?? {} }, doneWhen),
        },
      ]),
    );
    const waitsOn = new Map<string, number[]>();
    for (const link of blockRows) {
      if (link.kind !== BLOCKS) continue;
      const blocker = blockers.get(link.fromId);
      if (!blocker || blocker.over || !blockers.has(link.toId)) continue;
      waitsOn.set(link.toId, [...(waitsOn.get(link.toId) ?? []), blocker.number]);
    }
    const key = (n: number) => `${row.key}-${n}`;
    const board: ListBoard = {
      project: {
        id: row.id,
        key: row.key,
        name: row.name,
        color: row.color,
        timeZone,
        doneWhen,
        progressBy: readProgressBy(row.progressBy, propertyList),
        releaseBy: readReleaseBy(row.releaseBy, propertyList),
        sprintBy: readSprintBy(row.sprintBy, propertyList),
      },
      today: todayIn(timeZone),
      members: inProject(memberRows, row.id).map(({ projectId: _, ...m }) => ({
        ...m,
        kind: m.kind === "agent" ? ("agent" as const) : ("human" as const),
        /* Nothing on Home asks whether an agent listens. */
        listeningAt: null,
      })),
      former: [],
      properties: propertyList,
      views: viewList,
      /* The words of a task are left out: no filter and no count reads them.
         Its parent is in, because a Parent rule reads it. */
      tasks: here.map((t) => ({
        id: t.id,
        number: t.number,
        key: key(t.number),
        title: t.title,
        description: "",
        position: t.position,
        createdAt: t.createdAt.toISOString(),
        updatedAt: t.updatedAt.toISOString(),
        archivedAt: null,
        values: valuesByTask.get(t.id) ?? {},
        checklistTotal: 0,
        checklistDone: 0,
        commentCount: 0,
        blockedBy: (waitsOn.get(t.id) ?? []).sort((a, b) => a - b).map(key),
        parts: null,
        parentId: parentOf.get(t.id) ?? null,
      })),
      runs: inProject(runRows, row.id).map((r) => ({
        taskId: r.taskId,
        status: r.status as RunStatus,
        updatedAt: r.updatedAt.toISOString(),
        beatAt: r.beatAt.toISOString(),
        agent: { id: r.agentId, name: r.agentName, color: r.agentColor, emoji: r.agentEmoji },
      })),
      archived: inProject(archivedRows, row.id).map((t) => ({
        id: t.id,
        key: key(t.number),
        title: "",
        archivedAt: t.archivedAt!.toISOString(),
      })),
    };
    if (!noViews) out.pulse.set(row.id, { ...board, former: formerIn(pulseGroups, row.id) });
    if (forList.has(row.id))
      out.lists.set(row.id, { ...board, former: formerIn(listGroups, row.id) });
  }
  return out;
}

/**
 * What a chart reads of each of these projects, by project: its names, its
 * zone, its day and its properties with their options, read as the board
 * reads them. Three statements for every project together, and no board.
 * The caller has already checked that the person is in each one.
 */
export async function chartBoards(
  projectIds: string[],
): Promise<Map<string, ChartBoard & { today: string }>> {
  const out = new Map<string, ChartBoard & { today: string }>();
  if (projectIds.length === 0) return out;
  const [projectRows, propRows, optRows] = await Promise.all([
    db
      .select({
        id: projects.id,
        key: projects.key,
        name: projects.name,
        timeZone: projects.timeZone,
        typeBy: projects.typeBy,
      })
      .from(projects)
      .where(inArray(projects.id, projectIds)),
    db
      .select()
      .from(properties)
      .where(inArray(properties.projectId, projectIds))
      .orderBy(byPos(properties.position)),
    db
      .select(optionColumns)
      .from(propertyOptions)
      .innerJoin(properties, eq(properties.id, propertyOptions.propertyId))
      .where(inArray(properties.projectId, projectIds))
      .orderBy(byPos(propertyOptions.position)),
  ]);
  for (const row of projectRows) {
    const own = propRows.filter((p) => p.projectId === row.id);
    const ids = new Set(own.map((p) => p.id));
    const timeZone = readTimeZone(row.timeZone);
    out.set(row.id, {
      project: { id: row.id, key: row.key, name: row.name, timeZone },
      today: todayIn(timeZone),
      properties: readDefaults(
        withOptions(
          own,
          optRows.filter((o) => ids.has(o.propertyId)),
        ),
        row.typeBy,
      ),
    });
  }
  return out;
}

/** `formerRows` for these person properties, of every project at once. */
function formerOf(propertyIds: string[]) {
  /* Distinct first, as `formerRows` reads it, so Home and the board name the
     same people for the same cost. */
  const named = db
    .selectDistinct({
      projectId: properties.projectId,
      propertyId: properties.id,
      value: sql<string>`${taskValues.value} #>> '{}'`.as("value"),
    })
    .from(taskValues)
    .innerJoin(properties, eq(properties.id, taskValues.propertyId))
    .innerJoin(tasks, and(eq(tasks.id, taskValues.taskId), isNull(tasks.deletedAt)))
    .where(
      and(inArray(properties.id, propertyIds), sql`jsonb_typeof(${taskValues.value}) = 'string'`),
    )
    .as("named");
  return db
    .selectDistinct({ projectId: named.projectId, propertyId: named.propertyId, ...formerColumns })
    .from(named)
    .innerJoin(users, sql`${users.id} = ${asUserId(named.value)}`)
    .where(
      sql`not exists (select 1 from ${projectMembers} where ${projectMembers.projectId} = ${named.projectId} and ${projectMembers.userId} = ${users.id})`,
    )
    .orderBy(asc(users.name));
}

/** One project as a page that follows all of them draws it. */
export type ProjectNow = {
  id: string;
  key: string;
  name: string;
  color: string;
  /** The questions: the "for you" number. */
  waiting: number;
  /** The hand-overs, said apart because nobody can tell whom one is for. */
  handedOver: number;
  agents: AgentAtWork[];
  /** The newest line of the feed, or null on a project that wrote none. */
  lastAt: string | null;
};

/**
 * Every project of a person, in their Home order, with who is at work in each.
 *
 * It answers every page that follows all of a person's projects, so it is
 * read on every ring and costs the same three statements and one sweep
 * however many projects there are: no board is read. Working and silent go
 * through `agentsNamed`, over the rule Home reads; a run that waits is in
 * `waiting` or `handedOver` and never at work.
 */
export async function listProjectsNow(userId: string): Promise<ProjectNow[]> {
  const lastAt = sql<
    Date | string | null
  >`(select max(a.created_at) from ${activity} a where a.project_id = ${projects}.id)`;
  const rows = await db
    .select({
      id: projects.id,
      key: projects.key,
      name: projects.name,
      color: projects.color,
      waiting: waitingIn(),
      handedOver: handedIn(),
      lastAt,
    })
    .from(projectMembers)
    .innerJoin(projects, eq(projects.id, projectMembers.projectId))
    .where(eq(projectMembers.userId, userId))
    .orderBy(byPos(projectMembers.position), desc(projectMembers.createdAt));
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);

  /* The board sweeps before it reads its runs, so this does too: a run past
     its lease is gone from Home, and must be gone here. */
  await sweepLostOnce(ids);
  const runs = await db
    .select({
      projectId: agentRuns.projectId,
      status: agentRuns.status,
      updatedAt: agentRuns.updatedAt,
      beatAt: agentRuns.beatAt,
      agentId: users.id,
      agentName: users.name,
      agentColor: users.color,
      agentEmoji: users.avatarEmoji,
      taskNumber: tasks.number,
      projectKey: projects.key,
    })
    .from(agentRuns)
    .innerJoin(users, eq(users.id, agentRuns.agentId))
    /* As `ON_A_TASK_YOU_CAN_SEE`: a run on a deleted task is not drawn. */
    .innerJoin(tasks, and(eq(tasks.id, agentRuns.taskId), isNull(tasks.deletedAt)))
    .innerJoin(projects, eq(projects.id, agentRuns.projectId))
    .where(and(inArray(agentRuns.projectId, ids), isNull(agentRuns.endedAt)))
    .orderBy(asc(agentRuns.startedAt));

  const byProject = new Map<string, Parameters<typeof agentsNamed>[0]>();
  for (const run of runs) {
    const list = byProject.get(run.projectId) ?? [];
    list.push({
      status: run.status as RunStatus,
      updatedAt: run.updatedAt.toISOString(),
      beatAt: run.beatAt.toISOString(),
      agent: {
        id: run.agentId,
        name: run.agentName,
        color: run.agentColor,
        emoji: run.agentEmoji,
      },
      taskKey: `${run.projectKey}-${run.taskNumber}`,
    });
    byProject.set(run.projectId, list);
  }

  const now = Date.now();
  return rows.map(({ lastAt, ...row }) => ({
    ...row,
    agents: agentsNamed(byProject.get(row.id) ?? [], now),
    lastAt: lastAt === null ? null : new Date(lastAt).toISOString(),
  }));
}

/**
 * How many lines of the feed each project wrote on each recent day, by the
 * day in its own zone, as the charts cut them. One query for every project on
 * Home, over the feed's index by project and time. It reaches a day further
 * back than the bars, because no zone is more than fourteen hours from UTC;
 * `pulseDays` drops what falls before the first bar.
 */
async function activityDays(projectIds: string[]): Promise<Map<string, ChartDay[]>> {
  const byProject = new Map<string, ChartDay[]>();
  if (projectIds.length === 0) return byProject;
  const day = sql<string>`to_char(${activity.createdAt} at time zone ${projects.timeZone}, 'YYYY-MM-DD')`;
  const rows = await db
    .select({ projectId: activity.projectId, day, count: sql<number>`count(*)::int` })
    .from(activity)
    .innerJoin(projects, eq(projects.id, activity.projectId))
    .where(
      and(
        inArray(activity.projectId, projectIds),
        gte(activity.createdAt, sql`now() - make_interval(days => ${PULSE_DAYS + 1})`),
      ),
    )
    .groupBy(activity.projectId, day);
  for (const { projectId, day, count } of rows) {
    const list = byProject.get(projectId) ?? [];
    list.push({ day, count });
    byProject.set(projectId, list);
  }
  return byProject;
}

/**
 * The newest row of the activity feed of each project: when, who, what and on
 * which task. A deleted task's line names it in its data, because its row is
 * gone. One statement for every project, each walking the feed's index by
 * project and time to its first row.
 */
async function lastChanges(projectIds: string[]): Promise<Map<string, LastChange>> {
  const out = new Map<string, LastChange>();
  if (projectIds.length === 0) return out;
  const newest = db
    .select({
      createdAt: activity.createdAt,
      who: users.name,
      taskNumber: tasks.number,
      title: sql<string | null>`coalesce(${tasks.title}, ${activity.data}->>'title')`.as(
        "last_title",
      ),
      key: sql<string | null>`${activity.data}->>'key'`.as("last_key"),
      kind: activity.kind,
      propertyId: sql<string | null>`${activity.data}->>'propertyId'`.as("last_property"),
      value: sql<string | null>`${activity.data}->>'value'`.as("last_value"),
    })
    .from(activity)
    .leftJoin(tasks, eq(tasks.id, activity.taskId))
    .leftJoin(users, eq(users.id, activity.actorId))
    .where(eq(activity.projectId, projects.id))
    .orderBy(desc(activity.createdAt), desc(activity.id))
    .limit(1)
    .as("newest");
  const rows = await db
    .select({
      projectId: projects.id,
      projectKey: projects.key,
      createdAt: newest.createdAt,
      who: newest.who,
      taskNumber: newest.taskNumber,
      title: newest.title,
      key: newest.key,
      kind: newest.kind,
      propertyId: newest.propertyId,
      value: newest.value,
    })
    .from(projects)
    .innerJoinLateral(newest, sql`true`)
    .where(inArray(projects.id, projectIds));
  for (const { projectId, projectKey, ...row } of rows) {
    out.set(projectId, {
      at: new Date(row.createdAt).toISOString(),
      who: row.who,
      taskKey: row.taskNumber === null ? row.key : `${projectKey}-${row.taskNumber}`,
      taskTitle: row.title,
      kind: row.kind,
      propertyId: row.propertyId,
      value: row.value,
    });
  }
  return out;
}

/**
 * Creates the project, with the default property set and views, or with the
 * setup of `from`, a project the person is a member of. One transaction: a
 * source that answers 404 leaves no project behind.
 */
export async function createProject(userId: string, name: string, key: string, from?: string) {
  return db.transaction(async (tx) => {
    const [project] = await tx
      .insert(projects)
      .values({
        name,
        key: key.toUpperCase(),
        color: pickProjectColor(key.toUpperCase()),
        ownerId: userId,
      })
      .returning();

    await joinProject(tx, { projectId: project.id, userId, role: "owner" });

    if (from) {
      await writeSetupFrom(tx, userId, project.id, from);
      return project;
    }

    const propRanks = rankSequence(DEFAULT_PROPERTIES.length);
    const byName = new Map<string, string>();
    const optionByName = new Map<string, string>();
    let doneWhen: DoneWhen | null = null;

    for (let i = 0; i < DEFAULT_PROPERTIES.length; i += 1) {
      const def = DEFAULT_PROPERTIES[i];
      const [prop] = await tx
        .insert(properties)
        .values({
          projectId: project.id,
          name: def.name,
          type: def.type,
          position: propRanks[i],
          config: {},
        })
        .returning({ id: properties.id });
      byName.set(def.name, prop.id);

      if (def.options?.length) {
        const optRanks = rankSequence(def.options.length);
        const options = await tx
          .insert(propertyOptions)
          .values(
            def.options.map((o, j) => ({
              propertyId: prop.id,
              name: o.name,
              color: o.color,
              icon: o.icon ?? null,
              position: optRanks[j],
            })),
          )
          .returning({ id: propertyOptions.id, name: propertyOptions.name });
        for (const o of options) optionByName.set(`${def.name}:${o.name}`, o.id);
        /* Without a done rule nothing is ever over: Ship archives nothing and
           a blocker never frees. */
        const last = options.find((o) => o.name === def.options!.at(-1)!.name);
        if (def.endsInDone && last) doneWhen = { propertyId: prop.id, optionIds: [last.id] };
      }
    }

    if (doneWhen) {
      await tx.update(projects).set({ doneWhen }).where(eq(projects.id, project.id));
    }

    const viewRanks = rankSequence(DEFAULT_VIEWS.length);
    await tx.insert(views).values(
      DEFAULT_VIEWS.map((v, i) => ({
        projectId: project.id,
        name: v.name,
        kind: v.kind,
        groupById: v.groupBy ? (byName.get(v.groupBy) ?? null) : null,
        position: viewRanks[i],
        isDefault: v.isDefault,
        config: defaultViewConfig(v, optionByName),
      })),
    );

    return project;
  });
}

/* ------------------------------------------------------------------ */
/* Views                                                               */
/* ------------------------------------------------------------------ */

type ViewRow = typeof views.$inferSelect;

/**
 * A view as the board sees it. The filters go through `readFilters`, so a rule
 * whose property or option was deleted never leaves this function. That is the
 * only cleanup there is: nothing rewrites a view when a property goes.
 *
 * `lens` is the rules the person reading added to this view, and only theirs,
 * with the order they picked and the widths they dragged beside them. It is
 * read the same way and for the same reason: a lens is saved once and read for
 * months, so it outlives the property it names just as a view's rule does.
 * Nothing is passed for an agent, which has no lens.
 */
export function toViewDTO(row: ViewRow, propertyList: PropertyDTO[], lens?: unknown): ViewDTO {
  return {
    id: row.id,
    name: row.name,
    /* A word nobody recognises is a board, which is what every view was
       before this column existed. */
    kind: (VIEW_KINDS as readonly string[]).includes(row.kind) ? (row.kind as ViewKind) : "board",
    groupById: row.groupById,
    position: row.position,
    isDefault: row.isDefault,
    filters: readFilters((row.config as { filters?: unknown } | null)?.filters, propertyList),
    lens: readFilters(lens, propertyList),
    sort: readSort((row.config as { sort?: unknown } | null)?.sort, propertyList),
    lensSort: readLensSort(lens, propertyList),
    lensWidths: readLensWidths(lens, propertyList),
    lensBoardWidth: readLensBoardWidth(lens),
    startFolded: readStartFolded(
      (row.config as { startFolded?: unknown } | null)?.startFolded,
      row.groupById,
      propertyList,
    ),
    nested: readNested((row.config as { nested?: unknown } | null)?.nested),
    cardView: ownCardView(row.cardView, propertyList),
    dates: readTimelineDates((row.config as { dates?: unknown } | null)?.dates, propertyList),
  };
}

/** The properties of a project with their options, as the board sees them. */
/**
 * The property the board is grouped by when nobody has chosen a view. The
 * default card view leaves it off the card, because the columns already say it.
 *
 * Only a board is asked. A list has no columns to say it, so letting one answer
 * would put a property back on every card in a project that never arranged one
 * — on the day somebody made their main view a list.
 */
export async function defaultGroupById(projectId: string, tx?: Tx): Promise<string | null> {
  const rows = await (tx ?? db)
    .select({ groupById: views.groupById, isDefault: views.isDefault, kind: views.kind })
    .from(views)
    .where(eq(views.projectId, projectId))
    .orderBy(byPos(views.position));
  return mainBoardGroupById(rows);
}

/** What every read of an option selects, so the DTO is the same wherever it is sent. */
export const optionColumns = {
  id: propertyOptions.id,
  propertyId: propertyOptions.propertyId,
  name: propertyOptions.name,
  color: propertyOptions.color,
  icon: propertyOptions.icon,
  position: propertyOptions.position,
  startAt: propertyOptions.startAt,
  targetAt: propertyOptions.targetAt,
  shippedAt: propertyOptions.shippedAt,
  note: propertyOptions.note,
};

/**
 * The day in the project's zone, as the board reads it. A route that decides
 * by "current" asks this, so it answers for the same day the screen draws.
 */
export async function projectToday(projectId: string, tx?: Tx): Promise<string> {
  const [row] = await (tx ?? db)
    .select({ timeZone: projects.timeZone })
    .from(projects)
    .where(eq(projects.id, projectId))
    .limit(1);
  return todayIn(readTimeZone(row?.timeZone));
}

/**
 * The properties of a project, with their options.
 *
 * It takes a transaction for the one caller that has to read the board inside
 * the lock it is about to write under: an import reads the options it may land
 * on and then adds the ones it must, and a read from outside that transaction
 * could answer from before the import that went first.
 */
export async function loadProperties(projectId: string, tx?: Tx): Promise<PropertyDTO[]> {
  return readWhens(await loadRawProperties(projectId, tx));
}

/**
 * The properties with each rule as it was written. A rule a circle switches
 * off reads as none, so a question about a rule that may break that circle
 * has to start here, and read the rules again with its change in place.
 */
export async function loadRawProperties(projectId: string, tx?: Tx): Promise<PropertyDTO[]> {
  const handle = tx ?? db;
  const propRows = () =>
    handle
      .select()
      .from(properties)
      .where(eq(properties.projectId, projectId))
      .orderBy(byPos(properties.position));
  const optRows = () =>
    handle
      .select(optionColumns)
      .from(propertyOptions)
      .innerJoin(properties, eq(properties.id, propertyOptions.propertyId))
      .where(eq(properties.projectId, projectId))
      .orderBy(byPos(propertyOptions.position));
  /* A transaction is one pg client, which runs one statement at a time: two
     at once is a warning on pg@8 and an error on pg@9. Without one, each read
     takes a client of its own from the pool. */
  if (tx) return rawWithOptions(await propRows(), await optRows());
  const [props, opts] = await Promise.all([propRows(), optRows()]);
  return rawWithOptions(props, opts);
}

type PropRow = typeof properties.$inferSelect;
type OptRow = Omit<PropertyOptionDTO, "icon"> & { propertyId: string; icon: string | null };

export function toOptionDTO(o: Omit<OptRow, "propertyId">): PropertyOptionDTO {
  return {
    id: o.id,
    name: o.name,
    color: o.color,
    icon: readOptionIcon(o.icon),
    position: o.position,
    startAt: o.startAt,
    targetAt: o.targetAt,
    shippedAt: o.shippedAt,
    note: o.note,
  };
}

function withOptions(propRows: PropRow[], optRows: OptRow[]): PropertyDTO[] {
  /* Each rule is read afresh against the rest, so the board never carries a
     raw one. */
  return readWhens(rawWithOptions(propRows, optRows));
}

function rawWithOptions(propRows: PropRow[], optRows: OptRow[]): PropertyDTO[] {
  const optionsByProp = new Map<string, PropertyDTO["options"]>();
  for (const o of optRows) {
    const list = optionsByProp.get(o.propertyId) ?? [];
    list.push(toOptionDTO(o));
    optionsByProp.set(o.propertyId, list);
  }
  return propRows.map((p) => ({
    id: p.id,
    name: p.name,
    type: p.type as PropertyType,
    position: p.position,
    config: (p.config ?? {}) as PropertyDTO["config"],
    options: optionsByProp.get(p.id) ?? [],
  }));
}

/* ------------------------------------------------------------------ */
/* Board                                                               */
/* ------------------------------------------------------------------ */

/** A task of this project that is neither archived nor deleted. */
function liveIn(projectId: string) {
  return and(eq(tasks.projectId, projectId), isNull(tasks.archivedAt), isNull(tasks.deletedAt));
}

/**
 * The live tasks of one project, in the rank order every view shares.
 *
 * It asks for the live ones alone, so it walks the partial index and never
 * touches an archived or a deleted row. The checklist and comment counts come
 * from one grouped join over the same live tasks, not three subqueries a row.
 */
export function liveTaskRows(projectId: string, only?: string[]) {
  /* The inner rows name their tables by alias, because a bare `tasks` here
     would be the outer one. A checklist item and a comment are put end to
     end and counted in one pass. */
  const liveHere = (t: string) =>
    sql`${sql.raw(t)}.project_id = ${projectId} and ${sql.raw(t)}.archived_at is null and ${sql.raw(t)}.deleted_at is null${
      only
        ? sql` and ${sql.raw(t)}.id in (${sql.join(
            only.map((id) => sql`${id}`),
            sql`, `,
          )})`
        : sql``
    }`;
  const counts = sql`(
    select x.task_id,
      count(*) filter (where x.item)::int as total,
      count(*) filter (where x.item and x.done)::int as done,
      count(*) filter (where not x.item)::int as comments
    from (
      select ci.task_id, true as item, ci.done
      from ${checklistItems} ci join ${tasks} t on t.id = ci.task_id
      where ${liveHere("t")}
      union all
      select c.task_id, false, false
      from ${comments} c join ${tasks} t on t.id = c.task_id
      where ${liveHere("t")}
    ) x
    group by x.task_id
  ) counts`;
  return (
    db
      .select({
        id: tasks.id,
        number: tasks.number,
        title: tasks.title,
        description: tasks.description,
        position: tasks.position,
        createdAt: tasks.createdAt,
        updatedAt: tasks.updatedAt,
        createdBy: tasks.createdBy,
        checklistTotal: sql<number>`coalesce(counts.total, 0)`,
        checklistDone: sql<number>`coalesce(counts.done, 0)`,
        commentCount: sql<number>`coalesce(counts.comments, 0)`,
      })
      .from(tasks)
      .leftJoin(counts, sql`counts.task_id = ${tasks.id}`)
      .where(
        and(
          eq(tasks.projectId, projectId),
          isNull(tasks.archivedAt),
          isNull(tasks.deletedAt),
          only ? inArray(tasks.id, only) : undefined,
        ),
      )
      // the number keeps the order stable if two ranks ever match
      .orderBy(byPos(tasks.position), asc(tasks.number))
  );
}

/**
 * The few live tasks the card view preview in Settings draws, picked in the
 * database as `previewTasks` would pick them from the whole board: the ones
 * that carry the most values, and the heaviest parent beside them. Settings
 * never reads the rest.
 */
async function previewTaskRows(projectId: string) {
  const live = and(
    eq(tasks.projectId, projectId),
    isNull(tasks.archivedAt),
    isNull(tasks.deletedAt),
  );
  /* Empty is what `previewTasks` calls empty: no row, null, "" or []. */
  const weight = sql`(select count(*) from ${taskValues} tv where tv.task_id = ${tasks}.id
    and tv.value is not null and tv.value not in ('null'::jsonb, '""'::jsonb, '[]'::jsonb))`;
  /* A part counts while it is not deleted, as `partsOf` counts it on a board. */
  const hasParts = sql`exists (select 1 from ${taskLinks} l join ${tasks} c on c.id = l.to_id
    where l.from_id = ${tasks}.id and l.kind = ${PARENT} and c.deleted_at is null)`;
  const order = [desc(weight), byPos(tasks.position), asc(tasks.number)];
  const [heavy, parent] = await Promise.all([
    db
      .select({ id: tasks.id })
      .from(tasks)
      .where(live)
      .orderBy(...order)
      .limit(PREVIEW_COUNT),
    db
      .select({ id: tasks.id })
      .from(tasks)
      .where(and(live, hasParts))
      .orderBy(...order)
      .limit(1),
  ]);
  const ids = [...new Set([...heavy, ...parent].map((r) => r.id))];
  return ids.length ? liveTaskRows(projectId, ids) : [];
}

/**
 * The tasks at the far end of the preview's links, with what says whether
 * each is over. A deleted one is left out, as the board leaves it out.
 */
async function farEnds(ids: string[], doneWhen: DoneWhen | null) {
  if (ids.length === 0) return [];
  const [rows, held] = await Promise.all([
    db
      .select({ id: tasks.id, number: tasks.number, archivedAt: tasks.archivedAt })
      .from(tasks)
      .where(and(inArray(tasks.id, ids), isNull(tasks.deletedAt))),
    doneValues(ids, doneWhen),
  ]);
  return rows.map((r) => {
    const value = held.get(r.id);
    return {
      id: r.id,
      number: r.number,
      over: isOver(
        {
          archivedAt: r.archivedAt ? r.archivedAt.toISOString() : null,
          values: doneWhen && value !== undefined ? { [doneWhen.propertyId]: value } : {},
        },
        doneWhen,
      ),
    };
  });
}

/**
 * The archived tasks under each option with a target date, summed in the
 * database: the oldest day and the count, never the tasks. Shipping a release
 * archives its work, and the roadmap still has to say when it began and how
 * much it held. Which tasks they are is `archivedUnderOption`, asked when a
 * bar's panel opens, so a long archive adds no ids to every board read.
 */
function archivedUnderRows(projectId: string) {
  return db
    .select({
      optionId: propertyOptions.id,
      firstAt: sql<Date | string>`min(${tasks.createdAt})`,
      count: sql<number>`count(*)::int`,
    })
    .from(taskValues)
    .innerJoin(tasks, eq(tasks.id, taskValues.taskId))
    .innerJoin(
      propertyOptions,
      and(
        eq(propertyOptions.propertyId, taskValues.propertyId),
        sql`${taskValues.value} = to_jsonb(${propertyOptions.id}::text)`,
      ),
    )
    .where(
      and(
        eq(tasks.projectId, projectId),
        isNotNull(tasks.archivedAt),
        isNull(tasks.deletedAt),
        isNotNull(propertyOptions.targetAt),
      ),
    )
    .groupBy(propertyOptions.id);
}

/** One archived task as the board read takes it from the database. */
type ArchivedRow = {
  id: string;
  number: number;
  title: string;
  position: string;
  archivedAt: Date;
  shippedIn: string | null;
};

/**
 * The archived tasks, in the few columns a search and a link need, and the
 * stamp of that list. No values and no counts: nothing draws an archived
 * task, and its panel asks for the rest itself.
 *
 * The stamp is a hash of everything the list carries, the project key
 * included, because the key of every row is built from it. A caller that
 * already holds the list sends its stamp as `held`; when that is still the
 * stamp, no row leaves the database and `rows` is null. It is one statement,
 * because the board read holds no transaction: a stamp read apart from its
 * rows could name a list of another moment, and a browser would keep that
 * list for good.
 *
 * A task deleted while it was archived is not here. It is deleted, and a
 * deleted task never reaches the browser; the drawer lists it, and putting it
 * back makes it archived again.
 */
export function archivedSql(projectId: string, held: string | null, shipped: boolean) {
  /* The release the changelog lists it under, read as `readShipped` reads
     it: a shipped option of a release type, never a closed sprint. The
     newest one wins when two releases name it. Only the Archived page draws
     it, so a board read is spared a subquery for every archived task. */
  const shippedIn = shipped
    ? sql`(
        select po.name
        from ${taskValues} tv
        join ${properties} pr on pr.id = tv.property_id
        join ${propertyOptions} po on po.property_id = pr.id
          and tv.value = to_jsonb(po.id::text)
        where tv.task_id = t.id
          and po.shipped_at is not null
          and pr.type in (${sql.join(
            PROPERTY_TYPES.filter(isRelease).map((type) => sql`${type}`),
            sql`, `,
          )})
        order by po.shipped_at desc
        limit 1
      )`
    : sql`null::text`;
  /* Both halves walk the position index in rank order, so neither sorts.
     The rows are aggregated into one value only when the stamp differs, and
     the planner skips that scan altogether when it does not. The Archived
     page draws the release, which the stamp does not cover, so it always
     takes the rows. */
  const order = sql`t.position collate "C" asc, t.number asc`;
  const archived = sql`t.project_id = p.id and t.archived_at is not null and t.deleted_at is null`;
  const send = shipped ? sql`true` : sql`h.stamp is distinct from ${held}::text`;
  return sql`
    select p.key, h.stamp, y.list
    from ${projects} p
    cross join lateral (
      select md5(p.key || '|' || coalesce(string_agg(
        json_build_array(t.id, t.number, t.title, t.position, t.archived_at)::text,
        ',' order by ${order}
      ), '')) as stamp
      from ${tasks} t
      where ${archived}
    ) h
    left join lateral (
      select json_agg(
        json_build_array(t.id, t.number, t.title, t.position, t.archived_at, ${shippedIn})
        order by ${order}
      ) as list
      from ${tasks} t
      where ${archived} and ${send}
    ) y on true
    where p.id = ${projectId}
  `;
}

export async function archivedRead(
  projectId: string,
  held: string | null,
  shipped: boolean,
): Promise<{ stamp: string; key: string; rows: ArchivedRow[] | null }> {
  const result = await db.execute(archivedSql(projectId, held, shipped));
  const [row] = result.rows as {
    key: string;
    stamp: string;
    list: [string, number, string, string, string, string | null][] | string | null;
  }[];
  if (!row) throw new Error(`No project ${projectId}.`);
  if (!shipped && row.stamp === held) return { stamp: row.stamp, key: row.key, rows: null };
  /* A driver may hand json back as its text. */
  const list = typeof row.list === "string" ? JSON.parse(row.list) : row.list;
  return {
    stamp: row.stamp,
    key: row.key,
    rows: ((list ?? []) as [string, number, string, string, string, string | null][]).map(
      ([id, number, title, position, archivedAt, shippedIn]) => ({
        id,
        number: Number(number),
        title,
        position,
        archivedAt: new Date(archivedAt),
        shippedIn,
      }),
    ),
  };
}

/* ------------------------------------------------------------------ */
/* Links                                                               */
/* ------------------------------------------------------------------ */

/**
 * Every link of one kind in one project, as the pairs of ids they are.
 * Blocked-by unless the caller asks for the parent rows.
 *
 * Both ends of a link are always in one project — the write refuses anything
 * else — so joining on one end names the whole set. The circle check walks
 * these, under the project lock, in the transaction that writes the new one.
 */
export async function projectLinks(
  projectId: string,
  tx: Tx | typeof db,
  kind: typeof BLOCKS | typeof PARENT = BLOCKS,
): Promise<LinkEdge[]> {
  return tx
    .select({ fromId: taskLinks.fromId, toId: taskLinks.toId })
    .from(taskLinks)
    .innerJoin(tasks, eq(tasks.id, taskLinks.toId))
    .where(and(eq(tasks.projectId, projectId), eq(taskLinks.kind, kind)));
}

/**
 * Every parent row of one project, for the board's count of done parts, with
 * whether each part is archived. An archived part is done, and saying so here
 * spares the board an archived row of its own. A deleted part is left out,
 * because `partsOf` does not count it. The circle check reads `projectLinks`,
 * which keeps every row.
 */
export function parentLinks(projectId: string): Promise<(LinkEdge & { archived: boolean })[]> {
  return db
    .select({
      fromId: taskLinks.fromId,
      toId: taskLinks.toId,
      archived: sql<boolean>`${tasks.archivedAt} is not null`,
    })
    .from(taskLinks)
    .innerJoin(tasks, eq(tasks.id, taskLinks.toId))
    .where(
      and(eq(tasks.projectId, projectId), eq(taskLinks.kind, PARENT), isNull(tasks.deletedAt)),
    );
}

/**
 * What these tasks wait on: the blocker rows that point at them, and never a
 * parent row, which would put a chain on a card that waits on nothing.
 */
export function waitingLinks(taskIds: string[]): Promise<LinkEdge[]> {
  return db
    .select({ fromId: taskLinks.fromId, toId: taskLinks.toId })
    .from(taskLinks)
    .where(and(inArray(taskLinks.toId, taskIds), eq(taskLinks.kind, BLOCKS)));
}

/** A task as a link route needs it: the key it wears and the board it is on. */
export type TaskCard = { id: string; key: string; projectId: string; gone: boolean };

/**
 * A few tasks by id, with the key a person says out loud.
 *
 * The key is built from the project prefix and never stored, so naming a task
 * in a sentence — the circle refusal, the feed line — means reading both. The
 * transaction is passed in when the answer has to be the one the lock is
 * holding.
 */
export async function taskCards(ids: string[], tx?: Tx): Promise<Map<string, TaskCard>> {
  if (ids.length === 0) return new Map();
  const rows = await (tx ?? db)
    .select({
      id: tasks.id,
      number: tasks.number,
      projectId: tasks.projectId,
      deletedAt: tasks.deletedAt,
      projectKey: projects.key,
    })
    .from(tasks)
    .innerJoin(projects, eq(projects.id, tasks.projectId))
    .where(inArray(tasks.id, ids));

  return new Map(
    rows.map((r) => [
      r.id,
      {
        id: r.id,
        key: `${r.projectKey}-${r.number}`,
        projectId: r.projectId,
        gone: r.deletedAt !== null,
      },
    ]),
  );
}

/**
 * The tasks at the other end of one task's links, one direction at a time.
 *
 * An archived task is here: over is what archived usually means, and a link
 * nobody can see is a link nobody can remove. A deleted one is not, because a
 * deleted task is off every board, list, search and count.
 */
async function linkedTasks(taskId: string, way: "blockedBy" | "blocks" | "parent" | "children") {
  /* The far end of a row names this task as `to` when it waits or is a part. */
  const isTo = way === "blockedBy" || way === "parent";
  const mine = isTo ? taskLinks.toId : taskLinks.fromId;
  const other = isTo ? taskLinks.fromId : taskLinks.toId;
  const kind = way === "blockedBy" || way === "blocks" ? BLOCKS : PARENT;
  return db
    .select({
      id: tasks.id,
      number: tasks.number,
      title: tasks.title,
      archivedAt: tasks.archivedAt,
    })
    .from(taskLinks)
    .innerJoin(tasks, eq(tasks.id, other))
    .where(and(eq(mine, taskId), eq(taskLinks.kind, kind), isNull(tasks.deletedAt)))
    .orderBy(
      ...(way === "children" ? [byPos(tasks.position), asc(tasks.number)] : [asc(tasks.number)]),
    );
}

/**
 * The other side of every Tasks property: the tasks whose value names this
 * one. Nothing is stored for it, so it is asked of the values themselves, by
 * containment, on the Tasks properties of this project alone.
 *
 * An archived task is here for the reason it is in `linkedTasks`: a link
 * nobody can see is a link nobody can take off. A deleted one is not, and
 * nor is this task, which a write refuses to name anyway.
 */
async function pointersOf(taskId: string, projectId: string): Promise<TaskDetailDTO["pointedBy"]> {
  const rows = await db
    .select({
      propertyId: taskValues.propertyId,
      id: tasks.id,
      number: tasks.number,
      title: tasks.title,
      archivedAt: tasks.archivedAt,
      projectKey: projects.key,
    })
    .from(taskValues)
    .innerJoin(properties, eq(properties.id, taskValues.propertyId))
    .innerJoin(tasks, eq(tasks.id, taskValues.taskId))
    .innerJoin(projects, eq(projects.id, tasks.projectId))
    .where(
      and(
        eq(properties.projectId, projectId),
        eq(properties.type, "relation"),
        sql`${taskValues.value} @> ${JSON.stringify([taskId])}::jsonb`,
        isNull(tasks.deletedAt),
        sql`${tasks.id} <> ${taskId}`,
      ),
    )
    .orderBy(byPos(properties.position), asc(tasks.number));
  const byProperty = new Map<string, TaskDetailDTO["pointedBy"][number]>();
  for (const r of rows) {
    const list = byProperty.get(r.propertyId) ?? { propertyId: r.propertyId, tasks: [] };
    list.tasks.push({
      id: r.id,
      key: `${r.projectKey}-${r.number}`,
      title: r.title,
      archived: r.archivedAt !== null,
    });
    byProperty.set(r.propertyId, list);
  }
  return [...byProperty.values()];
}

/** What these tasks hold for the one property the project calls done. */
async function doneValues(
  ids: string[],
  doneWhen: DoneWhen | null,
): Promise<Map<string, TaskValue>> {
  if (!doneWhen || ids.length === 0) return new Map();
  const rows = await db
    .select({ taskId: taskValues.taskId, value: taskValues.value })
    .from(taskValues)
    .where(and(inArray(taskValues.taskId, ids), eq(taskValues.propertyId, doneWhen.propertyId)));
  return new Map(rows.map((r) => [r.taskId, r.value as TaskValue]));
}

/**
 * How many tasks hold a real value for one property, archived ones included.
 *
 * The question the owner answers before deleting a property has to name what
 * the cascade really takes, and the cascade does not care whether a task is on
 * a board. Counting in the browser cannot answer it: the board does not carry
 * the values of an archived task, and one day it will not carry every live
 * task either.
 *
 * It is asked when the delete row is pressed, and never on a board read. Every
 * board load used to pay for a number the owner reads once a month.
 *
 * Empty is what the card and the filter call empty — no row, null, "" or an
 * empty list — so the number reads the same as the board does.
 *
 * A deleted task is not counted. Its values will go with it when the sweep
 * takes it, so naming them in the question would price a cost the owner
 * cannot see and did not ask about.
 */
export async function countPropertyValues(propertyId: string): Promise<number> {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(taskValues)
    .innerJoin(tasks, eq(tasks.id, taskValues.taskId))
    .where(
      and(
        eq(taskValues.propertyId, propertyId),
        isNull(tasks.deletedAt),
        sql`${taskValues.value} is not null
            and ${taskValues.value} <> 'null'::jsonb
            and ${taskValues.value} <> '""'::jsonb
            and ${taskValues.value} <> '[]'::jsonb`,
      ),
    );
  return row?.count ?? 0;
}

/**
 * The rules one person added to the views of this project, by view id.
 *
 * Only ever this one person's. A lens is not a shared row, so asking for
 * anybody else's — or asking as an agent, which has none — answers nothing.
 */
async function loadLenses(
  projectId: string,
  viewerId: string | null,
): Promise<Map<string, unknown>> {
  if (!viewerId) return new Map();
  const rows = await db
    .select({ viewId: viewLenses.viewId, filters: viewLenses.filters })
    .from(viewLenses)
    .innerJoin(views, eq(views.id, viewLenses.viewId))
    .where(and(eq(viewLenses.userId, viewerId), eq(views.projectId, projectId)));
  return new Map(rows.map((r) => [r.viewId, r.filters]));
}

/**
 * The users a person value in this project names who are no longer members.
 *
 * Leaving deletes only the membership, so their tasks still name them, and
 * clearing those values would lose who did the work. They come back as a list
 * of their own, apart from `members`, because nothing that offers a person may
 * offer somebody who left. A person who rejoins is a member again and drops
 * out of this list with nothing written.
 */
export function formerRows(projectId: string) {
  /* Most of a long-lived project is archived, and its archive holds most of
     its person values, so the values are made distinct first. The pattern,
     the cast, the users join and the membership then run once a person. */
  const named = db
    .selectDistinct({ value: sql<string>`${taskValues.value} #>> '{}'`.as("value") })
    .from(taskValues)
    .innerJoin(properties, eq(properties.id, taskValues.propertyId))
    /* A deleted task reaches no screen, so a name only it holds is offered
       nowhere. An archived task still counts: its work was done. */
    .innerJoin(tasks, and(eq(tasks.id, taskValues.taskId), isNull(tasks.deletedAt)))
    .where(
      and(
        eq(properties.projectId, projectId),
        eq(properties.type, "person"),
        sql`jsonb_typeof(${taskValues.value}) = 'string'`,
      ),
    )
    .as("named");
  return (
    db
      .selectDistinct(formerColumns)
      .from(named)
      /* The value is read as a uuid so the join can use the users key. A
       string that is not one reads as null and joins nothing, as before. */
      .innerJoin(users, sql`${users.id} = ${asUserId(named.value)}`)
      .where(
        sql`not exists (select 1 from ${projectMembers} where ${projectMembers.projectId} = ${projectId} and ${projectMembers.userId} = ${users.id})`,
      )
      .orderBy(asc(users.name))
  );
}

const formerColumns = {
  id: users.id,
  name: users.name,
  color: users.color,
  emoji: users.avatarEmoji,
  kind: users.kind,
};

/* Two spellings of one uuid are one person, which is why the outer reads
   stay distinct. */
function asUserId(text: SQLWrapper) {
  return sql`case when ${text} ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    then (${text})::uuid end`;
}

/**
 * `viewerId` is the person asking, so each view can carry their own lens and
 * nobody else's. An agent passes null: it reads the view's filters, which is
 * what the whole team sees, and a person's own narrowing never reaches it.
 */
export function loadBoard(
  projectId: string,
  role: string,
  viewerId?: string | null,
  agentActs?: AgentActs | null,
  shipped?: boolean,
): Promise<BoardData>;
export function loadBoard(
  projectId: string,
  role: string,
  viewerId: string | null,
  agentActs: AgentActs | null,
  shipped: boolean,
  /* The stamp of the archived list the caller holds, or null. */
  held: string | null,
): Promise<BoardAnswer>;
export function loadBoard(
  projectId: string,
  role: string,
  viewerId: string | null = null,
  agentActs: AgentActs | null = null,
  /* Whether each archived task says the release it shipped in. Only the
     Archived page draws that, so only it asks. */
  shipped = false,
  held: string | null = null,
): Promise<BoardAnswer> {
  /* Only an agent carries switches, so they are the sign of who asks. */
  return loadProject(
    projectId,
    role,
    viewerId,
    "board",
    agentActs !== null,
    agentActs,
    shipped,
    held,
  );
}

/**
 * What a view's queue reads: the board with no archive and no stopped run.
 * An agent's watcher asks after every ring, so each archived row read here
 * would be paid many times an hour, and `viewQueue` reads none of them. No
 * lens either: the queue is the view's, whoever asks.
 */
export function loadQueueBoard(
  projectId: string,
  role: string,
  agentActs: AgentActs | null = null,
): Promise<BoardData> {
  /* With no archive read the list is empty, never left out. */
  return loadProject(
    projectId,
    role,
    null,
    "queue",
    agentActs !== null,
    agentActs,
  ) as Promise<BoardData>;
}

/**
 * What Settings reads: the board's shape, with only the few tasks the card
 * view preview draws and a count of the rest. Renaming a property on a
 * project of thousands of tasks must not download every value it holds, and
 * Settings answers the stream with this, not with the board.
 */
export function loadSettings(
  projectId: string,
  role: string,
  viewerId: string | null = null,
  /* An agent's switches, or null for a person. Only an agent carries them,
     so they are also the sign of who asks, as in `loadBoard`. */
  agentActs: AgentActs | null = null,
): Promise<BoardData> {
  return loadProject(
    projectId,
    role,
    viewerId,
    "preview",
    agentActs !== null,
    agentActs,
  ) as Promise<BoardData>;
}

async function loadProject(
  projectId: string,
  role: string,
  viewerId: string | null,
  /* The whole board; Settings' preview of a few tasks; or a view's queue,
     which is the board's live half and no archive or stopped run. */
  read: "board" | "preview" | "queue",
  /* An agent reads no email and no invite: a token that leaks must not hand
     out who is on the board or who is asked to join it. */
  forAgent: boolean,
  /* An agent's switches, or null for a person, who always passes. */
  agentActs: AgentActs | null = null,
  shipped = false,
  held: string | null = null,
): Promise<BoardAnswer> {
  /* The sender runs on the read path as the lease does, and for the same
     reason: a board is read far more often than any schedule would fire, and
     a retry a minute old should go out without a job this project would then
     have to run, watch and ship. It is started, never awaited. */
  kickSender();
  // An ask that waited long enough is emailed on the same road.
  kickAskMail();
  const preview = read === "preview";
  const whole = read === "board";

  const [projectRow] = await db.select().from(projects).where(eq(projects.id, projectId)).limit(1);

  const [
    memberRows,
    inviteRows,
    propRows,
    optRows,
    viewRows,
    taskRows,
    archive,
    lenses,
    underRows,
    formerList,
    liveValues,
    liveWaits,
  ] = await Promise.all([
    db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        color: users.color,
        emoji: users.avatarEmoji,
        kind: users.kind,
        role: projectMembers.role,
        /* The newest moment any live token of this agent held the stream.
           Two watchers on one agent are one agent listening. */
        listeningAt: sql<
          Date | string | null
        >`(select max(${agentTokens.listeningAt}) from ${agentTokens} where ${agentTokens.agentId} = ${users}.id and ${agentTokens.projectId} = ${projectId} and ${agentTokens.revokedAt} is null)`,
      })
      .from(projectMembers)
      .innerJoin(users, eq(users.id, projectMembers.userId))
      .where(eq(projectMembers.projectId, projectId))
      .orderBy(asc(users.name)),
    /* Nothing a queue answers names an invite. */
    forAgent || read === "queue"
      ? []
      : db
          .select({
            email: projectInvites.email,
            createdAt: projectInvites.createdAt,
            hash: projectInvites.hash,
            expiresAt: projectInvites.expiresAt,
            role: projectInvites.role,
          })
          .from(projectInvites)
          .where(eq(projectInvites.projectId, projectId))
          .orderBy(asc(projectInvites.createdAt)),
    db
      .select()
      .from(properties)
      .where(eq(properties.projectId, projectId))
      .orderBy(byPos(properties.position)),
    db
      .select(optionColumns)
      .from(propertyOptions)
      .innerJoin(properties, eq(properties.id, propertyOptions.propertyId))
      .where(eq(properties.projectId, projectId))
      .orderBy(byPos(propertyOptions.position)),
    db.select().from(views).where(eq(views.projectId, projectId)).orderBy(byPos(views.position)),
    preview ? previewTaskRows(projectId) : liveTaskRows(projectId),
    whole ? archivedRead(projectId, held, shipped) : null,
    loadLenses(projectId, viewerId),
    whole ? archivedUnderRows(projectId) : [],
    /* The preview cards name a person who left as the board does. */
    formerRows(projectId),
    /* The values and the blockers of the live tasks, joined to them on the
       same predicate, as `readParts` reads them: no list of ids goes back to
       the database, and Postgres refuses a statement past 65,535 of them.
       Nothing draws an archived task, so its values are fetched when its
       panel asks for them and not before. The preview reads its few by id. */
    preview
      ? null
      : db
          .select({
            taskId: taskValues.taskId,
            propertyId: taskValues.propertyId,
            value: taskValues.value,
          })
          .from(taskValues)
          .innerJoin(tasks, eq(tasks.id, taskValues.taskId))
          .where(liveIn(projectId)),
    /* Only what the cards on this board wait on. What they block is the
       panel's half of the chain, and the panel asks for it itself. */
    preview
      ? null
      : db
          .select({ fromId: taskLinks.fromId, toId: taskLinks.toId })
          .from(taskLinks)
          .innerJoin(tasks, eq(tasks.id, taskLinks.toId))
          .where(and(liveIn(projectId), eq(taskLinks.kind, BLOCKS))),
  ]);

  const taskIds = taskRows.map((t) => t.id);
  /* A task archived between the two reads is in one and not the other, so
     what is not in the task rows adds nothing. */
  const drawn = new Set(taskIds);
  const [valueRows, runs, linkRows, parentRows, taskCount] = await Promise.all([
    liveValues
      ? liveValues.filter((v) => drawn.has(v.taskId))
      : taskIds.length
        ? db.select().from(taskValues).where(inArray(taskValues.taskId, taskIds))
        : Promise.resolve([]),
    /* Settings draws no run. The stopped ones read after the open ones,
       because the sweep inside the first is what closes a silent run. A
       queue sweeps and reads the open ones, and draws no stopped one. */
    preview
      ? { open: [], stopped: [] }
      : loadOpenRuns(projectId).then(async (open) => ({
          open,
          stopped: whole ? await loadStoppedRuns(projectId) : [],
        })),
    liveWaits
      ? liveWaits.filter((l) => drawn.has(l.toId))
      : taskIds.length
        ? waitingLinks(taskIds)
        : Promise.resolve([]),
    /* Every parent row, because a parent counts its archived parts too, and
       each says whether its part is archived, so the count needs no archived
       row of its own. The preview needs only the parts of its own few. */
    !taskIds.length
      ? Promise.resolve([])
      : preview
        ? db
            .select({ fromId: taskLinks.fromId, toId: taskLinks.toId })
            .from(taskLinks)
            .where(and(inArray(taskLinks.fromId, taskIds), eq(taskLinks.kind, PARENT)))
        : parentLinks(projectId),
    /* The rename of a key and the delete of the project name what they cost. */
    preview
      ? db
          .select({ count: sql<number>`count(*)::int` })
          .from(tasks)
          .where(and(eq(tasks.projectId, projectId), isNull(tasks.deletedAt)))
          .then(([row]) => row?.count ?? 0)
      : undefined,
  ]);

  const valuesByTask = new Map<string, Record<string, TaskValue>>();
  for (const v of valueRows) {
    const bag = valuesByTask.get(v.taskId) ?? {};
    bag[v.propertyId] = v.value as TaskValue;
    valuesByTask.set(v.taskId, bag);
  }

  /* The defaults are read against the Type, so a deleted type or value
     reads as none on the board and in Settings alike. */
  const propertyList = readDefaults(withOptions(propRows, optRows), projectRow.typeBy);

  const viewList: ViewDTO[] = viewRows.map((v) => toViewDTO(v, propertyList, lenses.get(v.id)));

  /* The card a project has before anybody arranges one is the card it drew
     before this page existed, and that card leaves out the columns. So the
     main board says which property those are. */
  const cardView: CardView = readCardView(
    projectRow.cardView,
    propertyList,
    mainBoardGroupById(viewList),
  );

  /*
   * What each card waits on, as the keys of the blockers that are not over.
   *
   * Over is read afresh here, exactly as a filter is: archived always counts,
   * and the project may name one option of one property beside it. A link to
   * a task that was deleted is not counted at all — a deleted task is off
   * every board, list and count, and a chain glyph is a count.
   */
  const doneWhen = readDoneWhen(projectRow.doneWhen, propertyList);
  /* The zone is read afresh, exactly as the filters above are: a name this
     runtime no longer knows answers UTC rather than throwing the board away. */
  const timeZone = readTimeZone(projectRow.timeZone);
  const blockers = new Map<string, { number: number; over: boolean }>();
  for (const t of taskRows) {
    blockers.set(t.id, {
      number: t.number,
      over: isOver({ archivedAt: null, values: valuesByTask.get(t.id) ?? {} }, doneWhen),
    });
  }
  /* An archived blocker is over and draws nothing, so it needs no entry. */
  /* The preview holds a few live tasks and nothing else, so the ends of their
     links are read on their own. */
  if (preview) {
    const far = [...linkRows.map((l) => l.fromId), ...parentRows.map((l) => l.toId)];
    const ends = await farEnds(
      [...new Set(far)].filter((id) => !blockers.has(id)),
      doneWhen,
    );
    for (const t of ends) blockers.set(t.id, { number: t.number, over: t.over });
  }
  /* A parent counts its parts by the same reading of over, so a part that
     blocks nothing reads done here exactly when it would on a chain. */
  const over = new Map([...blockers].map(([id, b]) => [id, b.over]));
  for (const e of parentRows) if ("archived" in e && e.archived) over.set(e.toId, true);
  const parts = partsOf(parentRows, over);
  /* One level deep, so a part has one parent row at most. */
  const parentOf = new Map(parentRows.map((e) => [e.toId, e.fromId]));

  const waitsOn = new Map<string, number[]>();
  for (const link of linkRows) {
    const blocker = blockers.get(link.fromId);
    if (!blocker || blocker.over) continue;
    const list = waitsOn.get(link.toId);
    if (list) list.push(blocker.number);
    else waitsOn.set(link.toId, [blocker.number]);
  }
  /* The glyph's tooltip names them, so the order has to be the same on every
     read. The number is the one order a key has. */
  for (const list of waitsOn.values()) list.sort((a, b) => a - b);

  const taskList: TaskDTO[] = taskRows.map((t) => ({
    id: t.id,
    number: t.number,
    key: `${projectRow.key}-${t.number}`,
    title: t.title,
    description: t.description,
    position: t.position,
    createdAt: t.createdAt.toISOString(),
    updatedAt: t.updatedAt.toISOString(),
    /* This list is the live one by construction, so the field is not read
       from the row: a task here is never archived. */
    archivedAt: null,
    values: valuesByTask.get(t.id) ?? {},
    checklistTotal: t.checklistTotal,
    checklistDone: t.checklistDone,
    commentCount: t.commentCount,
    blockedBy: (waitsOn.get(t.id) ?? []).map((n) => `${projectRow.key}-${n}`),
    parts: parts.get(t.id) ?? null,
    parentId: parentOf.get(t.id) ?? null,
    createdBy: t.createdBy,
  }));

  /* The keys come from the key the stamp was worked out with, so a rename
     read between the two statements cannot hide under the stamp. */
  const archivedList: ArchivedTaskDTO[] | undefined = (archive ? archive.rows : [])?.map((t) => ({
    id: t.id,
    number: t.number,
    key: `${archive?.key ?? projectRow.key}-${t.number}`,
    title: t.title,
    position: t.position,
    archivedAt: (t.archivedAt as Date).toISOString(),
    shippedIn: t.shippedIn,
  }));

  const members: MemberDTO[] = memberRows.map((m) => ({
    id: m.id,
    name: m.name,
    email: forAgent ? null : m.email,
    color: m.color,
    emoji: m.emoji,
    role: m.role,
    kind: m.kind === "agent" ? "agent" : "human",
    listeningAt: m.listeningAt ? new Date(m.listeningAt).toISOString() : null,
  }));

  return {
    project: {
      id: projectRow.id,
      name: projectRow.name,
      key: projectRow.key,
      color: projectRow.color,
      ownerId: projectRow.ownerId,
      role,
      doneWhen,
      progressBy: readProgressBy(projectRow.progressBy, propertyList),
      typeBy: readTypeBy(projectRow.typeBy, propertyList),
      releaseBy: readReleaseBy(projectRow.releaseBy, propertyList),
      sprintBy: readSprintBy(projectRow.sprintBy, propertyList),
      timeZone,
      publicChangelog: projectRow.publicChangelog,
      fileRetention: readFileRetention(projectRow.fileRetention),
      agentRules: viewerId ? projectRow.agentRules : null,
      mayStructure: agentActs ? agentMay(agentActs, "structure") : true,
    },
    /* The one clock this board reads. Every relative date rule on every view
       is measured against it, on the server now and in the browser after it
       hydrates, so both renders draw the same cards. */
    today: todayIn(timeZone),
    members,
    former: formerList.map((f) => ({ ...f, kind: f.kind === "agent" ? "agent" : "human" })),
    invites: inviteRows.map((i) => ({
      email: i.email,
      createdAt: i.createdAt.toISOString(),
      live: inviteIsLive(i, new Date()),
      role: i.role === "admin" ? ("admin" as const) : ("member" as const),
    })),
    properties: propertyList,
    views: viewList,
    cardView,
    rowRanks: readRowRanks(projectRow.rowRanks),
    tasks: taskList,
    ...(archivedList ? { archived: archivedList } : {}),
    ...(archive ? { archivedStamp: archive.stamp } : {}),
    archivedUnder: Object.fromEntries(
      underRows.map((r) => [
        r.optionId,
        {
          firstAt: new Date(r.firstAt).toISOString(),
          count: Number(r.count),
        },
      ]),
    ),
    runs: runs.open,
    stopped: runs.stopped,
    ...(taskCount === undefined ? {} : { taskCount }),
  };
}

/** How many lines of a task's activity one read hands over. */
export const ACTIVITY_PAGE = 60;

/**
 * A task's activity, newest first, sixty lines at a time: the newest with the
 * task, then the lines older than the one `before` names.
 *
 * One write stamps all its lines with one moment, so the order goes on to the
 * id, and the cursor is a line rather than a moment: a page that ends inside
 * a burst picks it up at the next line. The cursor's own stamp is read in SQL,
 * so a stamp with microseconds is compared whole.
 */
async function readTaskActivity(
  taskId: string,
  before: string | null,
): Promise<{ activity: ActivityDTO[]; more: boolean }> {
  const rows = await db
    .select({
      id: activity.id,
      kind: activity.kind,
      data: activity.data,
      createdAt: activity.createdAt,
      via: personalTokens.name,
      actorId: users.id,
      actorName: users.name,
      actorColor: users.color,
      actorEmoji: users.avatarEmoji,
      actorKind: users.kind,
    })
    .from(activity)
    .leftJoin(users, eq(users.id, activity.actorId))
    .leftJoin(personalTokens, eq(personalTokens.id, activity.viaTokenId))
    .where(
      and(
        eq(activity.taskId, taskId),
        before === null
          ? undefined
          : sql`(${activity.createdAt}, ${activity.id}) < (select created_at, id from activity where id = ${before})`,
      ),
    )
    .orderBy(desc(activity.createdAt), desc(activity.id))
    .limit(ACTIVITY_PAGE + 1);

  return {
    more: rows.length > ACTIVITY_PAGE,
    activity: rows.slice(0, ACTIVITY_PAGE).map((a) => ({
      id: a.id,
      kind: a.kind,
      data: (a.data ?? {}) as Record<string, unknown>,
      createdAt: a.createdAt.toISOString(),
      via: a.via,
      actor: a.actorId
        ? {
            id: a.actorId,
            name: a.actorName!,
            color: a.actorColor!,
            emoji: a.actorEmoji,
            kind: a.actorKind === "agent" ? ("agent" as const) : ("human" as const),
          }
        : null,
    })),
  };
}

/** The lines of a task older than the one named. A line of another task is no cursor. */
export async function loadActivityBefore(
  taskId: string,
  beforeLineId: string,
): Promise<{ activity: ActivityDTO[]; more: boolean }> {
  readId(beforeLineId, "line");
  const [cursor] = await db
    .select({ id: activity.id })
    .from(activity)
    .where(and(eq(activity.id, beforeLineId), eq(activity.taskId, taskId)))
    .limit(1);
  if (!cursor) throw new HttpError(404, "Line not found.");
  return readTaskActivity(taskId, beforeLineId);
}

/* ------------------------------------------------------------------ */
/* Task detail                                                         */
/* ------------------------------------------------------------------ */

export async function loadTaskDetail(taskId: string): Promise<TaskDetailDTO | null> {
  const [row] = await db
    .select({
      id: tasks.id,
      number: tasks.number,
      title: tasks.title,
      description: tasks.description,
      position: tasks.position,
      createdAt: tasks.createdAt,
      updatedAt: tasks.updatedAt,
      archivedAt: tasks.archivedAt,
      projectId: tasks.projectId,
      projectKey: projects.key,
      doneWhen: projects.doneWhen,
      creatorId: users.id,
      creatorName: users.name,
      creatorColor: users.color,
      creatorEmoji: users.avatarEmoji,
      creatorKind: users.kind,
    })
    .from(tasks)
    .innerJoin(projects, eq(projects.id, tasks.projectId))
    .leftJoin(users, eq(users.id, tasks.createdBy))
    .where(eq(tasks.id, taskId))
    .limit(1);

  if (!row) return null;

  const [
    valueRows,
    checkRows,
    commentRows,
    activityRows,
    runs,
    waits,
    holds,
    above,
    parts,
    files,
    pointedBy,
  ] = await Promise.all([
    db.select().from(taskValues).where(eq(taskValues.taskId, taskId)),
    db
      .select()
      .from(checklistItems)
      .where(eq(checklistItems.taskId, taskId))
      .orderBy(byPos(checklistItems.position)),
    db
      .select({
        id: comments.id,
        body: comments.body,
        createdAt: comments.createdAt,
        editedAt: comments.editedAt,
        byProject: comments.byProject,
        via: personalTokens.name,
        authorId: users.id,
        authorName: users.name,
        authorColor: users.color,
        authorEmoji: users.avatarEmoji,
        authorKind: users.kind,
      })
      .from(comments)
      .leftJoin(users, eq(users.id, comments.authorId))
      .leftJoin(personalTokens, eq(personalTokens.id, comments.viaTokenId))
      .where(eq(comments.taskId, taskId))
      .orderBy(asc(comments.createdAt)),
    readTaskActivity(taskId, null),
    loadTaskRuns(taskId),
    linkedTasks(taskId, "blockedBy"),
    linkedTasks(taskId, "blocks"),
    linkedTasks(taskId, "parent"),
    linkedTasks(taskId, "children"),
    attachmentsOn() ? listReady(taskId) : Promise.resolve([]),
    pointersOf(taskId, row.projectId),
  ]);

  /* Over is the project's word, read afresh: a property or an option that is
     gone falls back to archived. One read answers for both lists. */
  const doneWhen = readDoneWhen(row.doneWhen, await loadProperties(row.projectId));
  const heldValues = await doneValues(
    [...waits, ...holds, ...above, ...parts].map((t) => t.id),
    doneWhen,
  );
  const asLink = (t: (typeof waits)[number]): TaskLinkDTO => ({
    id: t.id,
    key: `${row.projectKey}-${t.number}`,
    title: t.title,
    over: isOver(
      {
        archivedAt: t.archivedAt ? t.archivedAt.toISOString() : null,
        values: doneWhen ? { [doneWhen.propertyId]: heldValues.get(t.id) ?? null } : {},
      },
      doneWhen,
    ),
  });
  const links = { blockedBy: waits.map(asLink), blocks: holds.map(asLink) };
  /* One parent at most: the write replaces it, so a second row is never there. */
  const parent = above.length ? asLink(above[0]) : null;
  const children = parts.map(asLink);

  const values: Record<string, TaskValue> = {};
  for (const v of valueRows) values[v.propertyId] = v.value as TaskValue;

  const checklist: ChecklistItemDTO[] = checkRows.map((c) => ({
    id: c.id,
    text: c.text,
    done: c.done,
    position: c.position,
  }));

  const commentList: CommentDTO[] = commentRows.map((c) => ({
    id: c.id,
    body: c.body,
    createdAt: c.createdAt.toISOString(),
    editedAt: c.editedAt?.toISOString() ?? null,
    byProject: c.byProject,
    via: c.via,
    author: c.authorId
      ? {
          id: c.authorId,
          name: c.authorName!,
          color: c.authorColor!,
          emoji: c.authorEmoji,
          kind: c.authorKind === "agent" ? "agent" : "human",
        }
      : null,
  }));

  return {
    id: row.id,
    number: row.number,
    key: `${row.projectKey}-${row.number}`,
    title: row.title,
    description: row.description,
    position: row.position,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    /* The detail answers for an archived task exactly as it does for a live
       one: the panel opens on a link, and a run that finished keeps its log. */
    archivedAt: row.archivedAt ? row.archivedAt.toISOString() : null,
    /* The account, not the membership: somebody who left made it all the same. */
    creator: row.creatorId
      ? {
          id: row.creatorId,
          name: row.creatorName!,
          color: row.creatorColor!,
          emoji: row.creatorEmoji,
          kind: row.creatorKind === "agent" ? "agent" : "human",
        }
      : null,
    values,
    checklistTotal: checklist.length,
    checklistDone: checklist.filter((c) => c.done).length,
    commentCount: commentList.length,
    blockedBy: links.blockedBy.filter((t) => !t.over).map((t) => t.key),
    parts: countParts(children),
    parentId: parent?.id ?? null,
    links,
    parent,
    children,
    pointedBy,
    checklist,
    comments: commentList,
    activity: activityRows.activity,
    activityMore: activityRows.more,
    run: runs.run,
    pastRuns: runs.pastRuns,
    pastRunsTotal: runs.pastRunsTotal,
    attachments: files.map(toAttachmentDTO),
    following: false,
  };
}

/** Whether one person follows one task. */
export async function followsTask(taskId: string, userId: string): Promise<boolean> {
  const [row] = await db
    .select({ taskId: taskFollowers.taskId })
    .from(taskFollowers)
    .where(and(eq(taskFollowers.taskId, taskId), eq(taskFollowers.userId, userId)))
    .limit(1);
  return Boolean(row);
}

/* ------------------------------------------------------------------ */
/* The drawer: what was deleted, and what has run out                  */
/* ------------------------------------------------------------------ */

/**
 * Takes away every deleted task of one project whose window is over.
 *
 * It runs on the write and on the read of the drawer, as the reset links are
 * swept by the write that makes one and as the lease closes a lost run on the
 * read path. There is no timer in Ushabti and this must not be the reason for
 * the first one.
 *
 * The price is named rather than hidden: a project that deletes one task and
 * then never deletes another, and never opens the drawer, keeps that row past
 * its thirty days. Nobody can see it — every read hides it — and the next
 * delete or the next look in the drawer takes it.
 *
 * This is the hard delete, and it is the one the route used to do: the
 * cascades on `tasks` take the values, the checklist, the comments, the runs
 * and the activity with it.
 */
export async function sweepDeleted(projectId: string, now = new Date()): Promise<number> {
  /* The cascade would take the file rows and leave their objects in the
     bucket with nothing pointing at them, so the rows are taken first, in the
     same transaction, and their keys handed to the bucket after it.

     The expired rows are locked first, in id order, and both deletes name
     that list. A put back holds its row while it checks it, so the sweep
     either skips a task being put back, or holds it until the task is gone.
     Without the lock a put back between the two deletes kept the task and
     lost its files. */
  const { gone, keys } = await db.transaction(async (tx) => {
    const expired = await tx
      .select({ id: tasks.id })
      .from(tasks)
      .where(
        and(
          eq(tasks.projectId, projectId),
          isNotNull(tasks.deletedAt),
          lt(tasks.deletedAt, sweepCutoff(now.getTime())),
        ),
      )
      .orderBy(asc(tasks.id))
      .for("no key update", { skipLocked: true });
    const ids = expired.map((t) => t.id);
    if (!ids.length) return { gone: [], keys: [] };
    const files = await tx
      .delete(attachments)
      .where(inArray(attachments.taskId, ids))
      .returning({ key: attachments.key });
    const gone = await tx.delete(tasks).where(inArray(tasks.id, ids)).returning({ id: tasks.id });
    return { gone, keys: files.map((f) => f.key) };
  });
  removeObjects(keys);
  return gone.length;
}

/**
 * What is in the drawer of one project, newest deleted first.
 *
 * It sweeps first, so the page never lists a row that is already past its
 * window and a put back can never answer for one.
 *
 * The rows are carried light, as the archived ones are: no values, no counts
 * and no description. A deleted task is not drawn anywhere — the row says
 * what it was and how long is left, and the way back is the only thing you
 * can do with it.
 */
export async function loadDeletedTasks(
  projectId: string,
  now = new Date(),
): Promise<DeletedTaskDTO[]> {
  await sweepDeleted(projectId, now);

  const rows = await db
    .select({
      id: tasks.id,
      number: tasks.number,
      title: tasks.title,
      position: tasks.position,
      deletedAt: tasks.deletedAt,
      projectKey: projects.key,
    })
    .from(tasks)
    .innerJoin(projects, eq(projects.id, tasks.projectId))
    .where(and(eq(tasks.projectId, projectId), isNotNull(tasks.deletedAt)))
    .orderBy(desc(tasks.deletedAt), asc(tasks.number));

  return rows.map((row) => {
    const at = (row.deletedAt as Date).toISOString();
    return {
      id: row.id,
      number: row.number,
      key: `${row.projectKey}-${row.number}`,
      title: row.title,
      position: row.position,
      deletedAt: at,
      goesAt: goesAt(at),
    };
  });
}

/* ------------------------------------------------------------------ */
/* Activity                                                            */
/* ------------------------------------------------------------------ */

/**
 * A project's activity after a moment, oldest first, for an agent that reads
 * what the stream rang about. The time index makes this one range scan.
 *
 * One write stamps all its lines with one moment, so a moment alone cannot
 * say where a page ended: a burst longer than a page would be read from its
 * start for ever. `afterId` names the last line read, and the lines of that
 * same millisecond after it in id order come next. It compares the
 * millisecond rather than the stamp because the stamp goes out as an ISO
 * string, and rows older than the webhooks carry microseconds.
 */
export async function loadActivityFeed(
  projectId: string,
  after: Date,
  limit: number,
  afterId: string | null = null,
): Promise<ActivityFeedEntryDTO[]> {
  const past = afterId
    ? and(
        gte(activity.createdAt, after),
        or(gte(activity.createdAt, new Date(after.getTime() + 1)), gt(activity.id, afterId)),
      )
    : gt(activity.createdAt, after);
  const rows = await db
    .select({
      id: activity.id,
      kind: activity.kind,
      taskId: activity.taskId,
      taskNumber: tasks.number,
      projectKey: projects.key,
      data: activity.data,
      createdAt: activity.createdAt,
      via: personalTokens.name,
      actorId: users.id,
      actorName: users.name,
      actorKind: users.kind,
    })
    .from(activity)
    .innerJoin(projects, eq(projects.id, activity.projectId))
    .leftJoin(tasks, eq(tasks.id, activity.taskId))
    .leftJoin(users, eq(users.id, activity.actorId))
    .leftJoin(personalTokens, eq(personalTokens.id, activity.viaTokenId))
    .where(and(eq(activity.projectId, projectId), past))
    .orderBy(asc(activity.createdAt), asc(activity.id))
    .limit(limit);

  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    taskId: r.taskId,
    taskKey: r.taskNumber === null ? null : `${r.projectKey}-${r.taskNumber}`,
    data: (r.data ?? {}) as Record<string, unknown>,
    createdAt: r.createdAt.toISOString(),
    via: r.via,
    actor: r.actorId
      ? {
          id: r.actorId,
          name: r.actorName ?? "",
          kind: r.actorKind === "agent" ? "agent" : "human",
        }
      : null,
  }));
}

/**
 * The project one task is in, or null when there is no such task to see.
 *
 * Every task route starts here, so this is the one place a deleted task turns
 * into a `404`. That is what delete means to whoever holds the id: the task is
 * gone, its values, its checklist, its comments and its runs answer nothing,
 * and no route has to remember the rule for itself.
 *
 * Put back is the one exception, and it asks below.
 */
export async function taskProjectId(taskId: string): Promise<string | null> {
  readId(taskId, "task");
  const [row] = await db
    .select({ projectId: tasks.projectId })
    .from(tasks)
    .where(and(eq(tasks.id, taskId), isNull(tasks.deletedAt)))
    .limit(1);
  return row?.projectId ?? null;
}

/**
 * The same question for the one route that has to see a deleted task.
 *
 * Put back is the way out of the drawer, so it must find what every other
 * route hides. It answers for a live task too, which is what makes a second
 * put back free: the update names the state it changes from and writes
 * nothing, exactly as a second archive does.
 */
export async function taskProjectIdEvenDeleted(taskId: string): Promise<string | null> {
  readId(taskId, "task");
  const [row] = await db
    .select({ projectId: tasks.projectId })
    .from(tasks)
    .where(eq(tasks.id, taskId))
    .limit(1);
  return row?.projectId ?? null;
}

export async function propertyProjectId(propertyId: string): Promise<string | null> {
  readId(propertyId, "property");
  const [row] = await db
    .select({ projectId: properties.projectId })
    .from(properties)
    .where(eq(properties.id, propertyId))
    .limit(1);
  return row?.projectId ?? null;
}

/**
 * The ids of the archived, not deleted tasks that hold one option, in board
 * order, so the panel a bar opens lists them as the board would. It matches
 * the value as `archivedUnderRows` does, so the list and the count agree.
 */
export async function archivedUnderOption(
  projectId: string,
  propertyId: string,
  optionId: string,
): Promise<string[]> {
  const rows = await db
    .select({ id: tasks.id })
    .from(taskValues)
    .innerJoin(tasks, eq(tasks.id, taskValues.taskId))
    .where(
      and(
        eq(tasks.projectId, projectId),
        eq(taskValues.propertyId, propertyId),
        isNotNull(tasks.archivedAt),
        isNull(tasks.deletedAt),
        sql`${taskValues.value} = to_jsonb(${optionId}::text)`,
      ),
    )
    .orderBy(byPos(tasks.position), asc(tasks.number));
  return rows.map((r) => r.id);
}

export async function optionPropertyId(optionId: string) {
  readId(optionId, "option");
  const [row] = await db
    .select({ propertyId: propertyOptions.propertyId, projectId: properties.projectId })
    .from(propertyOptions)
    .innerJoin(properties, eq(properties.id, propertyOptions.propertyId))
    .where(eq(propertyOptions.id, optionId))
    .limit(1);
  return row ?? null;
}

/**
 * The property a view may take its columns from, checked. Both view routes ask
 * the same question, and a board that groups by a text property has no columns
 * at all, so the answer is a refusal rather than an empty board.
 */
/**
 * The property a view may group by, checked. A roadmap draws a row per dated
 * option, and only a select option carries dates, so it takes a select alone.
 */
export async function groupPropertyId(
  projectId: string,
  propertyId: string,
  kind: ViewKind = "board",
  tx?: Tx,
): Promise<string> {
  readId(propertyId, "property");
  const [prop] = await (tx ?? db)
    .select({ id: properties.id, type: properties.type, projectId: properties.projectId })
    .from(properties)
    .where(eq(properties.id, propertyId))
    .limit(1);
  if (!prop || prop.projectId !== projectId)
    throw new HttpError(400, "That property is not in this project.");
  if (!GROUPABLE_TYPES.includes(prop.type as PropertyType)) {
    throw new HttpError(
      400,
      "A view can only group by a select, iteration, person or checkbox property.",
    );
  }
  if (kind === "roadmap" && !isSelect(prop.type))
    throw new HttpError(400, "A roadmap draws the options of a select property.");
  return prop.id;
}

export async function viewProjectId(viewId: string): Promise<string | null> {
  readId(viewId, "view");
  const [row] = await db
    .select({ projectId: views.projectId })
    .from(views)
    .where(eq(views.id, viewId))
    .limit(1);
  return row?.projectId ?? null;
}

export async function checklistTaskId(itemId: string): Promise<string | null> {
  readId(itemId, "checklist item");
  const [row] = await db
    .select({ taskId: checklistItems.taskId })
    .from(checklistItems)
    .where(eq(checklistItems.id, itemId))
    .limit(1);
  return row?.taskId ?? null;
}

export async function commentRow(commentId: string) {
  readId(commentId, "comment");
  const [row] = await db
    .select({
      id: comments.id,
      taskId: comments.taskId,
      authorId: comments.authorId,
      byProject: comments.byProject,
      body: comments.body,
      createdAt: comments.createdAt,
      editedAt: comments.editedAt,
    })
    .from(comments)
    .where(eq(comments.id, commentId))
    .limit(1);
  return row ?? null;
}

export { and, eq };
