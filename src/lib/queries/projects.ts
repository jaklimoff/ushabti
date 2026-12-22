import "server-only";
import { byPos } from "@/lib/order";
import { pickProjectColor } from "@/lib/colors";
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  activity,
  agentRuns,
  projectMembers,
  projects,
  properties,
  propertyOptions,
  taskLinks,
  taskValues,
  tasks,
  users,
  viewLenses,
  views,
} from "@/db/schema";
import { DEFAULT_PROPERTIES, DEFAULT_VIEWS, defaultViewConfig } from "../defaults";
import { HANDED, WAITS, type TaskName } from "../filters";
import { DAY_BIN_SECONDS, daysOfBins, readTimeZone, todayIn } from "../day";
import { BLOCKS, isOver, PARENT, readDoneWhen, type DoneWhen } from "../links";
import { readProgressBy } from "../progress";
import { readDefaults } from "../when";
import { readReleaseBy } from "../releases";
import { readSprintBy } from "../sprints";
import { rankSequence } from "../rank";
import { ON_A_TASK_YOU_CAN_SEE, sweepLostOnce } from "../runs";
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
} from "../pulse";
import type { ChartBoard, ChartDay } from "../charts";
import { joinProject } from "../membership";
import { writeSetupFrom } from "../setup-write";
import type { RunStatus, TaskValue } from "../types";
import { optionColumns, toViewDTO, withOptions } from "./views";
import { asUserId, formerColumns } from "./links";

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
  /* Minutes, not days: the day is worked out here, in the project's
     zone, so no zone name reaches the database. */
  const bin = sql<number>`floor(extract(epoch from ${activity.createdAt}) / ${sql.raw(String(DAY_BIN_SECONDS))})::int`;
  const rows = await db
    .select({
      projectId: activity.projectId,
      timeZone: projects.timeZone,
      bin,
      count: sql<number>`count(*)::int`,
    })
    .from(activity)
    .innerJoin(projects, eq(projects.id, activity.projectId))
    .where(
      and(
        inArray(activity.projectId, projectIds),
        gte(activity.createdAt, sql`now() - make_interval(days => ${PULSE_DAYS + 1})`),
      ),
    )
    .groupBy(activity.projectId, projects.timeZone, bin);
  const binsOf = new Map<string, { zone: string; bins: { bin: number; count: number }[] }>();
  for (const { projectId, timeZone, bin, count } of rows) {
    const entry = binsOf.get(projectId) ?? { zone: readTimeZone(timeZone), bins: [] };
    entry.bins.push({ bin, count });
    binsOf.set(projectId, entry);
  }
  for (const [projectId, { zone, bins }] of binsOf) {
    byProject.set(projectId, daysOfBins(bins, zone));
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
