import "server-only";
import { byPos } from "@/lib/order";
import { and, asc, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  checklistItems,
  comments,
  projects,
  properties,
  propertyOptions,
  taskLinks,
  taskValues,
  tasks,
} from "@/db/schema";
import { PREVIEW_COUNT } from "../card-view";
import { isOver, PARENT, type DoneWhen } from "../links";
import { isRelease } from "../changelog";
import { PROPERTY_TYPES, type NamedTaskDTO } from "../types";
import { doneValues } from "./done-values";

/** A task of this project that is neither archived nor deleted. */
export function liveIn(projectId: string) {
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
 * The tasks of a project as a filter names them, live and archived and never
 * a deleted one: every one, or only those of `only`. The ids go as one
 * parameter, because rules may name more than a statement takes.
 */
export async function taskNames(projectId: string, only?: string[]): Promise<NamedTaskDTO[]> {
  if (only && only.length === 0) return [];
  const rows = await db
    .select({
      id: tasks.id,
      number: tasks.number,
      projectKey: projects.key,
      title: tasks.title,
      position: tasks.position,
      updatedAt: tasks.updatedAt,
      archivedAt: tasks.archivedAt,
    })
    .from(tasks)
    .innerJoin(projects, eq(projects.id, tasks.projectId))
    .where(
      and(
        eq(tasks.projectId, projectId),
        isNull(tasks.deletedAt),
        only
          ? sql`${tasks.id} in (select jsonb_array_elements_text(${JSON.stringify(only)}::text::jsonb)::uuid)`
          : undefined,
      ),
    );
  return rows.map(({ projectKey, ...t }) => ({
    ...t,
    key: `${projectKey}-${t.number}`,
    updatedAt: t.updatedAt.toISOString(),
    archivedAt: t.archivedAt ? t.archivedAt.toISOString() : null,
  }));
}

/**
 * The few live tasks the card view preview in Settings draws, picked in the
 * database as `previewTasks` would pick them from the whole board: the ones
 * that carry the most values, and the heaviest parent beside them. Settings
 * never reads the rest.
 */
export async function previewTaskRows(projectId: string) {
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
export async function farEnds(ids: string[], doneWhen: DoneWhen | null) {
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
export function archivedUnderRows(projectId: string) {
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
