import "server-only";
import { byPos, byPosDown } from "@/lib/order";
import { and, asc, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { db } from "@/db";
import { projects, tasks } from "@/db/schema";
import { lockTasks } from "../task-locks";
import { isId } from "../ids";
import { MORE, RANK_CAP, rankAfter, rebalanceTail, TAIL_READ, type Rebalance } from "../rank";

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
