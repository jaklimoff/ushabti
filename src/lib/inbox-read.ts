import "server-only";
import { sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import { HttpError } from "./auth";
import type { ConcernReason } from "./concerns";
import { isId } from "./ids";
import { isMoment } from "./moment";
import { EVERYTHING, readInboxChoice, type InboxChoice, type InboxProject } from "./inbox-choice";
import {
  INBOX_PAGE,
  rowOf,
  waitingFirst,
  type InboxActor,
  type InboxCount,
  type InboxLine,
  type InboxPage,
  type InboxRow,
  type InboxTask,
} from "./inbox";

/*
 * The Inbox reads one person's pointers, over `activity_concerns_user_idx`,
 * and never a board. A pointer counts only while its project still has the
 * reader as a member: leaving deletes the membership and nothing else, so a
 * project somebody rejoins shows its lines again.
 */

/** A moment as the ISO words the browser and the cursor compare. */
const iso = (col: SQL) =>
  sql<string>`to_char(${col} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;

/** The reader's pointers on tasks that are still here, in projects they are in now. */
const mine = (userId: string) => sql`
  from activity_concerns c
  join activity a on a.id = c.activity_id
  join project_members m on m.project_id = a.project_id and m.user_id = ${userId}
  join tasks t on t.id = a.task_id and t.deleted_at is null
  where c.user_id = ${userId}`;

const list = (ids: readonly string[]) =>
  sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `,
  );

/**
 * The person's choice, read afresh against the projects they are in now, and
 * those projects in their Home order for the picker. One statement.
 */
export async function inboxChoiceOf(
  userId: string,
): Promise<{ choice: InboxChoice; projects: InboxProject[]; seenAt: string | null }> {
  /* The cursor rides along to the microsecond, so the count compares the
     moment that is stored and the sidebar keeps its two statements. */
  const result = await db.execute(sql`
    select u.inbox_choice as choice,
      to_char(u.inbox_seen_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "seenAt",
      coalesce((
        select json_agg(json_build_object('id', p.id, 'name', p.name, 'color', p.color)
                        order by m.position collate "C" nulls last, m.created_at desc)
          from project_members m
          join projects p on p.id = m.project_id
         where m.user_id = u.id
      ), '[]'::json) as projects
    from users u where u.id = ${userId}`);
  const [row] = result.rows as { choice: unknown; projects: unknown; seenAt: string | null }[];
  if (!row) return { choice: EVERYTHING, projects: [], seenAt: null };
  const json = (v: unknown) => (typeof v === "string" ? JSON.parse(v) : v);
  const projects = (json(row.projects) as InboxProject[]) ?? [];
  const choice = readInboxChoice(json(row.choice), new Set(projects.map((p) => p.id)));
  return { choice, projects, seenAt: row.seenAt ?? null };
}

/** Writes the person's choice, read afresh first. Answers what was written. */
export async function writeInboxChoice(userId: string, input: unknown) {
  const { projects } = await inboxChoiceOf(userId);
  const choice = readInboxChoice(input, new Set(projects.map((p) => p.id)));
  await db.execute(
    sql`update users set inbox_choice = ${JSON.stringify(choice)}::jsonb where id = ${userId}`,
  );
  return { choice, projects };
}

/**
 * Whether a line passes the choice, over `a` the line and the pointer's
 * reason, `c.reason` unless the read names it another way.
 * The choice has been read afresh, so every id in it is one the reader holds.
 */
function passes(choice: InboxChoice, reason: SQL = sql`c.reason`): SQL {
  const parts: SQL[] = [];
  if (choice.kinds.length) {
    parts.push(
      sql`${reason} in (${sql.join(
        choice.kinds.map((k) => sql`${k}`),
        sql`, `,
      )})`,
    );
  }
  if (choice.project) parts.push(sql`a.project_id = ${choice.project}::uuid`);
  /* A line with nobody behind it is neither a person's nor an agent's, as
     on the task's activity. */
  if (choice.who !== "all") {
    parts.push(sql`(select kind from users wu where wu.id = a.actor_id) = ${choice.who}`);
  }
  return parts.length ? sql.join(parts, sql` and `) : sql`true`;
}

/** A uuid the line's data names, or null: the data is jsonb and a cast of junk throws. */
const idIn = (key: string) =>
  sql`case when (a.data->>${key}) ~ '^[0-9a-fA-F-]{36}$' then (a.data->>${key})::uuid end`;

/** The cursor of one person: the moment of the newest line their Inbox drew. */
export async function inboxSeenAt(userId: string): Promise<string | null> {
  const result = await db.execute(
    sql`select ${iso(sql`inbox_seen_at`)} as "seenAt" from users where id = ${userId}`,
  );
  const [row] = result.rows as { seenAt: string | null }[];
  return row?.seenAt ?? null;
}

/**
 * How many rows of the Inbox are new: the tasks with a line after the
 * cursor; and whether it holds anything at all, which is what puts the
 * sidebar on a page for somebody with one project, whatever the choice. Only
 * the lines the choice shows count as new. Two statements, the choice with
 * the cursor and the count, so the sidebar's read keeps its fixed count.
 *
 * A pointer has no moment and line ids are random, so no walk of a person's
 * pointers can stop at the cursor. With a cursor the count takes the projects
 * the person is in now, walks each one's lines after the cursor
 * on `activity_project_time_idx`, and asks for each line's one pointer by
 * line and person, so its work grows with what is new and not with their
 * history. With no cursor every pointer is new, so it walks the pointers.
 * "Anything at all" is an `exists` and stops at the first pointer.
 */
export async function inboxCount(userId: string): Promise<InboxCount> {
  const { choice, seenAt } = await inboxChoiceOf(userId);
  const result = await db.execute(sql`
    select (${countSql(userId, choice, seenAt)}) as n,
           exists (select 1 ${mine(userId)}) as "any"`);
  const [row] = result.rows as { n: number | string; any: boolean }[];
  return { count: Number(row?.n ?? 0), any: Boolean(row?.any) };
}

/** The count of the tasks with a new line, as `inboxCount` reads it. */
export function countSql(userId: string, choice: InboxChoice, seenAt: string | null): SQL {
  if (seenAt === null) {
    return sql`select count(distinct a.task_id)::int ${mine(userId)} and ${passes(choice)}`;
  }
  /* The planner cannot guess how few lines are new, and given the chance it
     starts at the person's pointers. So the `offset 0` keeps the lateral
     read apart: each project walks its own lines after the cursor on the
     index, and each line asks for its one pointer, by line and person. */
  return sql`
    select count(distinct a.task_id)::int
      from project_members m
      cross join lateral (
        select a.task_id, a.project_id, a.actor_id,
               (select c.reason from activity_concerns c
                 where c.activity_id = a.id and c.user_id = ${userId}) as reason
          from activity a
         where a.project_id = m.project_id and a.created_at > ${seenAt}::timestamptz
        offset 0) a
      join tasks t on t.id = a.task_id and t.deleted_at is null
     where m.user_id = ${userId} and a.reason is not null and ${passes(choice, sql`a.reason`)}`;
}

/** Where Show earlier goes on from: the last row's moment and task. */
export type InboxBefore = { at: string; taskId: string };

/** Reads the `before` of a request; a bad one is a 400. */
export function readBefore(at: string | null, taskId: string | null): InboxBefore | null {
  if (at === null && taskId === null) return null;
  if (!at || !taskId || !isId(taskId) || !isMoment(at)) {
    throw new HttpError(400, "before and beforeTask go together: a moment and a task id.");
  }
  return { at: new Date(at).toISOString(), taskId };
}

/** A task of the Inbox with its newest line's moment and how many lines it folds. */
type Folded = { taskId: string; last: string; n: number | string };

/**
 * The tasks of the reader that may hold a waiting question. It starts from
 * the open waiting runs of their projects, which are few, and never from
 * their pointers, which only grow: the `offset 0` keeps the planner to that.
 * Whether the question still waits is `rowOf`'s to say.
 */
export function askedSql(userId: string): SQL {
  return sql`
    select r.task_id as "taskId", ${iso(sql`l.last`)} as last, l.n
      from project_members m
      join agent_runs r
        on r.project_id = m.project_id and r.ended_at is null and r.status = 'waiting'
      join tasks t on t.id = r.task_id and t.deleted_at is null
      cross join lateral (
        select max(x.created_at) as last, count(*)::int as n, bool_or(x.reason = 'ask') as asked
          from (
            select a.created_at,
                   (select c.reason from activity_concerns c
                     where c.activity_id = a.id and c.user_id = ${userId}) as reason
              from activity a
             where a.task_id = r.task_id
            offset 0) x
         where x.reason is not null) l
     where m.user_id = ${userId} and l.asked`;
}

/**
 * The group on top: every question that waits on the reader. It takes no
 * choice, because a question somebody hid would hold an agent with nobody told.
 */
async function readWaiting(reader: { id: string; name: string }): Promise<InboxRow[]> {
  const asked = (await db.execute(askedSql(reader.id))).rows as Folded[];
  return waitingFirst(await rowsOf(reader, asked, sql`true`));
}

/** One page of the Inbox, newest first, with the questions that wait beside it. */
export async function readInbox(
  reader: { id: string; name: string },
  before: InboxBefore | null = null,
): Promise<InboxPage> {
  const me = reader.id;
  const after = before
    ? sql`having (max(a.created_at), a.task_id) < (${before.at}::timestamptz, ${before.taskId}::uuid)`
    : sql``;
  const [{ choice, projects, seenAt: stored }, waiting] = await Promise.all([
    inboxChoiceOf(me),
    readWaiting(reader),
  ]);
  /* The browser compares moments as words, so the stored microseconds are cut
     to the milliseconds every other moment on the page has. */
  const seenAt = stored && `${stored.slice(0, 23)}Z`;
  const pass = passes(choice);
  const above = waiting.length
    ? sql`and a.task_id not in (${list(waiting.map((r) => r.taskId))})`
    : sql``;
  const grouped = await db.execute(sql`
    select a.task_id as "taskId", ${iso(sql`max(a.created_at)`)} as last, count(*)::int as n
    ${mine(me)} and ${pass} ${above}
    group by a.task_id
    ${after}
    order by max(a.created_at) desc, a.task_id desc
    limit ${INBOX_PAGE + 1}`);
  const found = grouped.rows as Folded[];
  const earlier = found.length > INBOX_PAGE;
  const rows = await rowsOf(reader, found.slice(0, INBOX_PAGE), pass);
  return { waiting, rows, seenAt, earlier, choice, projects };
}

/** The lines of some of a reader's tasks. */
export function linesSql(userId: string, ids: readonly string[], pass: SQL): SQL {
  return sql`
      with lines as (
        select a.id, a.task_id, a.project_id, a.actor_id, a.kind, a.data, a.created_at, c.reason,
          row_number() over (partition by a.task_id order by a.created_at desc, a.id desc) as rn,
          row_number() over (
            partition by a.task_id, c.reason = 'ask' order by a.created_at desc, a.id desc
          ) as arn
        from activity_concerns c
        join activity a on a.id = c.activity_id
        where c.user_id = ${userId} and a.task_id in (${list(ids)}) and ${pass}
      )
      select a.id, a.task_id as "taskId", a.kind, a.data, a.reason, ${iso(sql`a.created_at`)} as at,
        u.id as "actorId", u.name as "actorName", u.color as "actorColor",
        u.avatar_emoji as "actorEmoji", u.kind as "actorKind",
        exists (
          select 1 from project_members pm
           where pm.project_id = a.project_id and pm.user_id = a.actor_id
        ) as "actorIn",
        case a.kind
          when 'comment' then (select body from comments where id = ${idIn("commentId")})
          when 'description' then
            (select after from description_versions where id = ${idIn("versionId")})
        end as text,
        (select name from properties where id = ${idIn("propertyId")}) as property
      from lines a
      left join users u on u.id = a.actor_id
      where a.rn = 1 or (a.reason = 'ask' and a.arn = 1)`;
}

/** The rows of these tasks, in their order, folded from the lines that pass. */
async function rowsOf(
  reader: { id: string; name: string },
  page: readonly Folded[],
  pass: SQL,
): Promise<InboxRow[]> {
  if (page.length === 0) return [];
  const me = reader.id;
  const ids = page.map((r) => r.taskId);

  const [lineRows, taskRows] = await Promise.all([
    db.execute(linesSql(me, ids, pass)),
    db.execute(sql`
      select t.id, t.number, t.title, t.description, t.archived_at is not null as archived,
        p.id as "projectId", p.key, p.name, p.color, p.time_zone as "timeZone",
        ${iso(sql`r.asked_at`)} as "waitingSince", r.step,
        (select coalesce(json_agg(pr.name order by pr.position collate "C"), '[]'::json)
           from task_values v
           join properties pr on pr.id = v.property_id and pr.type = 'person'
          where v.task_id = t.id and v.value = to_jsonb(${me}::text)) as holds,
        (select f.reason from task_followers f where f.task_id = t.id and f.user_id = ${me})
          as follows
      from tasks t
      join projects p on p.id = t.project_id
      left join agent_runs r
        on r.task_id = t.id and r.ended_at is null and r.status = 'waiting'
      where t.id in (${list(ids)})`),
  ]);

  type LineRow = {
    id: string;
    taskId: string;
    kind: string;
    data: unknown;
    reason: string;
    at: string;
    actorId: string | null;
    actorName: string | null;
    actorColor: string | null;
    actorEmoji: string | null;
    actorKind: string | null;
    actorIn: boolean;
    text: string | null;
    property: string | null;
  };
  type TaskRow = {
    id: string;
    number: number | string;
    title: string;
    description: string;
    archived: boolean;
    projectId: string;
    key: string;
    name: string;
    color: string;
    timeZone: string;
    waitingSince: string | null;
    step: string | null;
    holds: unknown;
    follows: string | null;
  };

  /* A driver may hand json back as its text. */
  const json = (v: unknown) => (typeof v === "string" ? JSON.parse(v) : v);
  const tasks = new Map((taskRows.rows as TaskRow[]).map((t) => [t.id, t]));
  const newest = new Map<string, InboxLine>();
  const asks = new Map<string, InboxLine>();
  for (const row of lineRows.rows as LineRow[]) {
    const data = (json(row.data) ?? {}) as Record<string, unknown>;
    const actor: InboxActor | null = row.actorId
      ? {
          id: row.actorId,
          name: row.actorName ?? "",
          color: row.actorColor ?? "#6d5bd0",
          emoji: row.actorEmoji,
          kind: row.actorKind === "agent" ? "agent" : "human",
          gone: !row.actorIn,
        }
      : null;
    const task = tasks.get(row.taskId);
    const question =
      typeof data.question === "string" && data.question ? data.question : (task?.step ?? null);
    const line: InboxLine = {
      id: row.id,
      at: row.at,
      kind: row.kind,
      reason: row.reason as ConcernReason,
      data,
      actor,
      text: row.reason === "ask" ? question : row.text,
      property: row.property,
    };
    const held = newest.get(row.taskId);
    if (!held || line.at > held.at) newest.set(row.taskId, line);
    if (line.reason === "ask") asks.set(row.taskId, line);
  }

  return page.flatMap((g) => {
    const task = tasks.get(g.taskId);
    const line = newest.get(g.taskId);
    if (!task || !line) return [];
    const holds = json(task.holds);
    const whole: InboxTask = {
      taskId: task.id,
      key: `${task.key}-${task.number}`,
      title: task.title,
      description: task.description,
      archived: Boolean(task.archived),
      project: { id: task.projectId, name: task.name, color: task.color, timeZone: task.timeZone },
      last: g.last,
      lines: Number(g.n),
      newest: line,
      ask: asks.get(g.taskId) ?? null,
      waitingSince: task.waitingSince,
      holds: Array.isArray(holds) ? holds.filter((h): h is string => typeof h === "string") : [],
      follows: task.follows,
    };
    return [rowOf(whole, reader)];
  });
}

/**
 * Moves the cursor to a line the page drew, forward only. Two tabs that each
 * drew a different page cannot move it back.
 *
 * The cursor goes up to the newest line that concerns the person before the
 * first line the choice shows after the one drawn. So it passes the lines the
 * choice hides, and a line somebody turned down does not come back as new
 * when they widen the choice; while a line the choice shows that arrived
 * after the read stays new.
 *
 * It is capped by a line and never by the database's `now()`: a line carries
 * the app's clock, and a database clock a little behind it would hold the
 * cursor under the very line the page drew, which would then stay new.
 */
export async function moveInboxCursor(userId: string, at: string): Promise<string | null> {
  if (!isMoment(at)) throw new HttpError(400, "at is a moment in the years 0001 to 9999.");
  const moment = new Date(at).toISOString();
  const { choice } = await inboxChoiceOf(userId);
  await db.execute(sql`
    update users
       set inbox_seen_at = greatest(inbox_seen_at, mine.newest)
      from (
        select max(a.created_at) as newest
          from activity_concerns c
          join activity a on a.id = c.activity_id
         where c.user_id = ${userId}
           and a.created_at < coalesce((
             select min(a.created_at)
             ${mine(userId)} and a.created_at > ${moment}::timestamptz and ${passes(choice)}
           ), 'infinity'::timestamptz)
      ) mine
     where users.id = ${userId} and mine.newest is not null`);
  return inboxSeenAt(userId);
}
