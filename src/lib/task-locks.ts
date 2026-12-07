import "server-only";
import { asc, inArray } from "drizzle-orm";
import { tasks } from "@/db/schema";
import type { Tx } from "./queries";

/**
 * Locks these tasks for the rest of the transaction, in one order, so two
 * writers over the same tasks queue rather than deadlock. Every write that
 * locks more than one task asks this, before its first write to any of them:
 * a writer that took some rows by id and others in whatever order an update
 * met them could meet a bulk edit the other way round. The lock is the no-key
 * kind: it still queues every other locker and writer of the row, and lets a
 * comment or a feed line check its foreign key without waiting.
 *
 * It sits apart from `hidden.ts` because `queries.ts` needs it, and
 * `hidden.ts` imports `queries.ts`.
 */
export async function lockTasks(tx: Tx, taskIds: string[]): Promise<void> {
  const ids = [...new Set(taskIds)];
  if (!ids.length) return;
  await tx
    .select({ id: tasks.id })
    .from(tasks)
    .where(inArray(tasks.id, ids))
    .orderBy(asc(tasks.id))
    .for("no key update");
}
