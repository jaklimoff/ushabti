import "server-only";
import { and, asc, desc, eq, inArray, isNotNull, lt } from "drizzle-orm";
import { db } from "@/db";
import { attachments, projects, tasks } from "@/db/schema";
import { removeObjects } from "../attachment-rows";
import { goesAt, sweepCutoff } from "../deleted";
import type { DeletedTaskDTO } from "../types";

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
