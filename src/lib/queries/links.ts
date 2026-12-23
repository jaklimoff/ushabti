import "server-only";
import { byPos } from "@/lib/order";
import { and, asc, desc, eq, inArray, isNull, sql, type SQLWrapper } from "drizzle-orm";
import { db } from "@/db";
import {
  activity,
  agentTokens,
  personalTokens,
  projectInvites,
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
import { readId } from "../api";
import { agentMay, type AgentActs } from "../roles";
import { HttpError } from "../auth";
import { inviteIsLive } from "../invite-link";
import { mainBoardGroupById, readCardView } from "../card-view";
import { readRowRanks } from "../row-order";
import { readTimeZone, todayIn } from "../day";
import { BLOCKS, isOver, PARENT, partsOf, readDoneWhen, type LinkEdge } from "../links";
import { readProgressBy } from "../progress";
import { readDefaults, readTypeBy } from "../when";
import { readReleaseBy } from "../releases";
import { readSprintBy } from "../sprints";
import { loadOpenRuns, loadStoppedRuns } from "../runs";
import { kickAskMail } from "../ask-sender";
import { kickSender } from "../webhooks";
import { readFileRetention } from "../file-retention";
import type {
  ActivityDTO,
  ArchivedTaskDTO,
  BoardAnswer,
  BoardData,
  CardView,
  MemberDTO,
  TaskDTO,
  TaskDetailDTO,
  TaskValue,
  ViewDTO,
} from "../types";
import { type Tx } from "./rank-locks";
import { optionColumns, toViewDTO, withOptions } from "./views";
import {
  archivedRead,
  archivedUnderRows,
  farEnds,
  liveIn,
  liveTaskRows,
  previewTaskRows,
} from "./board";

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
export async function linkedTasks(
  taskId: string,
  way: "blockedBy" | "blocks" | "parent" | "children",
) {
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
export async function pointersOf(
  taskId: string,
  projectId: string,
): Promise<TaskDetailDTO["pointedBy"]> {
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

export const formerColumns = {
  id: users.id,
  name: users.name,
  color: users.color,
  emoji: users.avatarEmoji,
  kind: users.kind,
};

/* Two spellings of one uuid are one person, which is why the outer reads
   stay distinct. */
export function asUserId(text: SQLWrapper) {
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
            invitedBy: projectInvites.invitedBy,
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
      invitedBy: i.invitedBy,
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
export async function readTaskActivity(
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
