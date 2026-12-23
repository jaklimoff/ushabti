import { and, eq, inArray, isNull } from "drizzle-orm";
import { db } from "@/db";
import { properties, propertyOptions, tasks, taskValues } from "@/db/schema";
import { logActivityIn } from "@/lib/activity";
import { lockTasks } from "@/lib/hidden";
import { body, broadcast, clientIdOf, guard, humanOnly, json, route } from "@/lib/api";
import { drawnColumnId } from "@/lib/board";
import { isId, lowerId } from "@/lib/ids";
import { onBoardSaid, readArchiveAsk } from "@/lib/bulk";
import type { TaskValue } from "@/lib/types";
import { coerceValue, loadProperty, type PropertyRow } from "@/lib/values";
import type { Tx } from "@/lib/queries";
import { HttpError } from "@/lib/auth";

type Ctx = { params: Promise<{ projectId: string }> };

/**
 * Archives several tasks at once: the ones somebody picked, or everything in
 * one column of the board.
 *
 * Two bodies, one route, because it is one act — cards leave the board and
 * keep their history — and one route is one place that says who may do it.
 * `taskIds` names the tasks the bar picked. `propertyId` and `value` name a
 * column, and never a column id, because the server has no idea what a column
 * is: a column *is* one value of the property the view groups by, and
 * `drawnColumnId` is the same answer the board itself draws with. It also
 * answers the column that holds the tasks with no value at all: that one is
 * `value: null`.
 *
 * It is `humanOnly` for both. One call here can clear forty cards off the
 * board, and taking a handful of tasks off it is a decision about the board
 * rather than work on a task. An agent archives the one task it finished,
 * through the task route.
 */
export const POST = route<Ctx>(async (req, ctx) => {
  const { projectId } = await ctx.params;
  const { user } = await guard(projectId);
  humanOnly(user);

  const input = await body<{ taskIds?: unknown; propertyId?: unknown; value?: unknown }>(req);
  const read = readArchiveAsk(input);
  if (!read.ok) throw new HttpError(400, read.said);

  /* The column is read once to know which rows to hold, and again once they
     are held: a card dragged out of the column, or a task deleted, in the
     moment between the two stays where it is and gets no line. The property
     and its value are read only here, before the transaction: inside it
     every query goes through the one connection it holds, or a busy pool
     keeps it waiting for a second one. */
  const ask = read.ask;
  let column: Column | null = null;
  let asked: string[];
  if (ask.kind === "tasks") {
    asked = await namedTasks(projectId, ask.ids);
  } else {
    column = await readColumn(projectId, ask.propertyId, ask.value);
    asked = await columnTasks(db, projectId, column);
  }

  /* One statement, and it names the state it changes from, exactly as
     archiving one task does. Only a row that really moved comes back, so a
     task that was already archived keeps the moment it first went and is
     counted out of the answer. That is what makes a retry free.

     One line on each task, exactly as archiving one task writes one line:
     the history of a task says what happened to it, however it happened.
     Through the funnel, and not by hand: a line written past it rings no
     webhook, and cards leaving the board is a change worth hearing about.
     The lines commit with the archive, as its last statement, and ring
     after the commit. */
  const { archived, ring } = asked.length
    ? await db.transaction(async (tx) => {
        await lockTasks(tx, asked);
        const held = new Set(asked);
        const ids = column
          ? (await columnTasks(tx, projectId, column)).filter((id) => held.has(id))
          : asked;
        const moved = ids.length
          ? await tx
              .update(tasks)
              .set({ archivedAt: new Date(), updatedAt: new Date() })
              .where(and(inArray(tasks.id, ids), isNull(tasks.archivedAt), isNull(tasks.deletedAt)))
              .returning({ id: tasks.id })
          : [];
        const rung = await logActivityIn(
          tx,
          moved.map(({ id }) => ({
            projectId,
            taskId: id,
            actorId: user.id,
            kind: "archive",
            data: { action: "archived" },
          })),
        );
        return { archived: moved, ring: rung };
      })
    : { archived: [], ring: async () => {} };

  if (archived.length) {
    await ring();
    await broadcast({ projectId, scope: "board", clientId: clientIdOf(req) });
  }

  return json({ archived: archived.length });
});

/**
 * The tasks the caller named, once every one of them is this board's.
 *
 * A bad id refuses the whole call rather than archiving the rest: the answer
 * is a count, and a count that says two where three were named tells nobody
 * which one stayed. An already archived task is not a bad id — the call says
 * what those tasks should be, and they already are.
 */
async function namedTasks(projectId: string, ids: string[]): Promise<string[]> {
  const rows = await db
    .select({ id: tasks.id })
    .from(tasks)
    .where(and(eq(tasks.projectId, projectId), inArray(tasks.id, ids), isNull(tasks.deletedAt)));

  const said = onBoardSaid(ids, rows);
  if (said) throw new HttpError(400, said);
  return ids;
}

type Column = { property: DrawnProperty; wanted: string };
type DrawnProperty = PropertyRow & {
  config: { dated?: boolean } | null;
  options: { id: string; shippedAt: string | null }[];
};

/** The column the body names: its property, and the column id of its value. */
async function readColumn(projectId: string, propertyId: string, value: unknown): Promise<Column> {
  const row = await loadProperty(propertyId);
  if (row.projectId !== projectId) {
    throw new HttpError(400, "That property is not in this project.");
  }
  /* The board draws a card of a shipped option in the "no value" column, so
     the options and whether they date are read with the property. */
  const [config] = await db
    .select({ config: properties.config })
    .from(properties)
    .where(eq(properties.id, row.id))
    .limit(1);
  const options = await db
    .select({ id: propertyOptions.id, shippedAt: propertyOptions.shippedAt })
    .from(propertyOptions)
    .where(eq(propertyOptions.propertyId, row.id));
  const property: DrawnProperty = {
    ...row,
    config: (config?.config ?? null) as { dated?: boolean } | null,
    options,
  };
  return { property, wanted: drawnColumnId(await columnValue(row, value), property) };
}

/**
 * The value that names a column. A person's column may be somebody who left:
 * the board keeps their cards under their name, so the archive takes them
 * there too, and it asks only for an id. `coerceValue` asks for a member,
 * because a card may not be given to somebody who left.
 */
async function columnValue(property: PropertyRow, value: unknown): Promise<TaskValue> {
  if (property.type !== "person" || value === null || value === undefined || value === "") {
    return coerceValue(property, value);
  }
  if (!isId(value)) throw new HttpError(400, "That person is not on this board.");
  return lowerId(value);
}

/** Every live task whose value puts it in the column. */
async function columnTasks(
  q: Tx | typeof db,
  projectId: string,
  { property, wanted }: Column,
): Promise<string[]> {
  /* A task with no row for this property is in the "no value" column, so the
     join is a left one and the filtering happens here rather than in SQL. */
  const rows = await q
    .select({ id: tasks.id, value: taskValues.value })
    .from(tasks)
    .leftJoin(
      taskValues,
      and(eq(taskValues.taskId, tasks.id), eq(taskValues.propertyId, property.id)),
    )
    .where(and(eq(tasks.projectId, projectId), isNull(tasks.archivedAt), isNull(tasks.deletedAt)));

  return rows
    .filter((r) => drawnColumnId(r.value as TaskValue, property) === wanted)
    .map((r) => r.id);
}
