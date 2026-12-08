import "server-only";
import { activity } from "@/db/schema";
import { batches } from "./batches";
import { writeConcerns } from "./concerns-write";
import type { Tx } from "./queries";
import { viaFor } from "./via";
import { kickSender, queueWebhooks, type Rung } from "./webhooks";

/**
 * The one funnel every change goes through.
 *
 * It sits in its own module because `runs.ts` writes activity too, and
 * `queries.ts` already reads `runs.ts`. Anything hung on this funnel — the
 * webhooks below, a digest later — then fires for a run the lease closed as
 * well, without the two modules importing each other.
 */

export type ActivityEntry = {
  projectId: string;
  taskId?: string | null;
  /** Null when the project itself acted, as a roll of an ended sprint does. */
  actorId: string | null;
  kind: string;
  data?: Record<string, unknown>;
  /**
   * The words a comment held before an edit, so `writeConcerns` can tell
   * whom the edit newly names. Never written: the line says that the words
   * changed, never what they said.
   */
  was?: string;
};

/** The doorbell for lines already written. Ringing it twice rings nothing. */
export type Ring = () => Promise<void>;

/**
 * The feed lines of a change, written through the change's own transaction.
 *
 * A line written after its change committed is lost when the process dies
 * between the two, and a watcher of /activity never hears of the change. So
 * there is no way to write a line outside a transaction. An import also reads
 * its own `import` lines back to decide which cards it already holds, which
 * only works when the lines and the reading share one transaction.
 *
 * The doorbell is handed back rather than rung, because a ring is about a
 * change that happened: the queue is written on another connection, and a
 * transaction that rolls back after it would have rung for nothing. The
 * caller rings once the transaction is over.
 */
export async function logActivityIn(tx: Tx, entries: ActivityEntry[]): Promise<Ring> {
  if (entries.length === 0) return async () => {};
  /* One moment for the whole call, written on the row rather than left to
     the database. The webhook that rings names it, and a receiver that reads
     the feed `after` that moment must land exactly on this line: a stamp a
     millisecond later would step over the very line it rang about. */
  const at = new Date();
  const lines = entries.map((entry) => ({ id: crypto.randomUUID(), entry }));
  /* In batches, all with the one moment: a column archive over many
     thousands of tasks would pass the parameters one statement takes. */
  for (const batch of batches(lines)) {
    await tx.insert(activity).values(
      batch.map(({ id, entry }) => ({
        id,
        projectId: entry.projectId,
        taskId: entry.taskId ?? null,
        actorId: entry.actorId,
        viaTokenId: viaFor(entry.actorId),
        kind: entry.kind,
        data: entry.data ?? {},
        createdAt: at,
      })),
    );
  }
  /* Who each line concerns, decided here so no writer of a line can forget
     it, and in the change's own transaction so it lives and dies with it. */
  await writeConcerns(tx, lines, at);

  /* The doorbell, never the change. It writes rows and touches no network, so
     the caller's write is already over by the time anything is sent. A ring
     that cannot be queued is lost, exactly as an event on a dropped socket
     is: the feed is the record, and a receiver reads it to catch up. */
  return async () => {
    try {
      const rung: Rung[] = entries.map((entry) => {
        /* One import writes a line on the project and one on every task it
           made, and a ship does the same for every task it touched. Each is
           one change, so it rings one doorbell: `queueWebhooks` folds the
           lines that share this. */
        const batchId = entry.data?.importId ?? entry.data?.shipId;
        return {
          projectId: entry.projectId,
          taskId: entry.taskId ?? null,
          kind: entry.kind,
          at,
          batchId: typeof batchId === "string" ? batchId : null,
        };
      });
      await queueWebhooks(rung);
      kickSender();
    } catch {
      // A webhook must never break the write that caused it.
    }
  };
}
