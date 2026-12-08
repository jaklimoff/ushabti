import "server-only";
import { and, eq, inArray, isNotNull, isNull, lt, sql } from "drizzle-orm";
import { db } from "@/db";
import { attachments, projects, tasks } from "@/db/schema";
import { logActivityIn, type Ring } from "./activity";
import { attachmentsOn } from "./attachments";
import { isDue, readFileRetention, RETENTION_MIN_DAYS, type FileRetention } from "./file-retention";
import { log } from "./log";

/**
 * Removes the files of archived tasks whose days are up, on a timer.
 *
 * It does not run on a read, as `sweepUnready` does: a project nobody opens
 * is the one whose old recordings fill the bucket. Several replicas each run
 * the timer, so a pass first takes an advisory lock and a replica that does
 * not get it skips the pass. It is the transaction form of the lock, as the
 * migration's is, because a pooler in transaction mode drops a session's.
 *
 * The row is marked in the transaction and the object goes after the commit,
 * so nothing can reach the object while it goes, and a slow bucket holds
 * neither the lock nor a transaction. The row stays, so the markdown that
 * names the file finds it and reads as the quiet line. Nothing here touches
 * a description, a comment or their history.
 */

export const SWEEP_EVERY_MS = 60 * 60 * 1000;

// Any number will do, as long as nothing else in the database takes it.
const SWEEP_LOCK = 7_268_520_330_002;

const DAY_MS = 24 * 60 * 60 * 1000;

export type SweepResult = { swept: boolean; removed: number };

type Removed = { id: string; projectId: string; taskId: string; key: string };

/**
 * One pass. It never throws: a sweep that fails is logged and tried next hour.
 *
 * `projectId` sweeps one project, for **Yes, apply** in Settings, and `wait`
 * waits for a pass another replica holds rather than skipping: that pass may
 * have read the rules before the new one landed, and the person was told
 * the files go now.
 */
export async function sweepFiles(
  now: Date = new Date(),
  { projectId, wait = false }: { projectId?: string; wait?: boolean } = {},
): Promise<SweepResult> {
  if (!attachmentsOn()) return { swept: false, removed: 0 };
  try {
    const pass = await db.transaction(async (tx) => {
      if (wait) {
        await tx.execute(sql`select pg_advisory_xact_lock(${SWEEP_LOCK})`);
      } else {
        const held = await tx.execute<{ got: boolean }>(
          sql`select pg_try_advisory_xact_lock(${SWEEP_LOCK}) as got`,
        );
        if (!held.rows[0]?.got) return null;
      }

      /* One read for every project: no rule is shorter than a day, so a
         file archived for less than that is never a candidate. Which kind a
         file is and what its project keeps is `isDue`'s, read afresh. */
      const candidates = await tx
        .select({
          id: attachments.id,
          mime: attachments.mime,
          archivedAt: tasks.archivedAt,
          fileRetention: projects.fileRetention,
        })
        .from(attachments)
        .innerJoin(tasks, eq(tasks.id, attachments.taskId))
        .innerJoin(projects, eq(projects.id, attachments.projectId))
        .where(
          and(
            isNotNull(attachments.readyAt),
            isNull(attachments.removedAt),
            isNull(tasks.deletedAt),
            lt(tasks.archivedAt, new Date(now.getTime() - RETENTION_MIN_DAYS * DAY_MS)),
            projectId ? eq(attachments.projectId, projectId) : undefined,
          ),
        );
      const days = new Map<string, number>();
      for (const c of candidates) {
        const rules = readFileRetention(c.fileRetention);
        if (!c.archivedAt || !isDue(c, c.archivedAt, rules, now.getTime())) continue;
        /* The whole days since the archive, as the quiet line counts them in
           removed-file.ts, so the feed and the file say one number. */
        days.set(c.id, Math.floor((now.getTime() - c.archivedAt.getTime()) / DAY_MS));
      }
      if (!days.size) return { removed: [] as Removed[], ring: (async () => {}) as Ring };

      /* The task must still be archived when the mark is written: one put
         back since the read stops its clock. A row somebody deleted since
         is not returned, so it writes no line. */
      const removed = await tx
        .update(attachments)
        .set({ removedAt: now })
        .where(
          and(
            inArray(attachments.id, [...days.keys()]),
            isNull(attachments.removedAt),
            sql`exists (select 1 from ${tasks} where ${tasks.id} = ${attachments.taskId}
              and ${tasks.archivedAt} is not null and ${tasks.deletedAt} is null)`,
          ),
        )
        .returning({
          id: attachments.id,
          projectId: attachments.projectId,
          taskId: attachments.taskId,
          key: attachments.key,
          name: attachments.name,
        });
      const lines = removed.map((row) => ({
        projectId: row.projectId,
        taskId: row.taskId,
        actorId: null,
        kind: "attachment",
        data: {
          action: "removed",
          attachmentId: row.id,
          name: row.name,
          swept: true,
          days: days.get(row.id),
        },
      }));
      const ring: Ring = await logActivityIn(tx, lines);
      return { removed, ring };
    });
    if (!pass) return { swept: false, removed: 0 };

    await pass.ring();
    await removeAll(pass.removed.map((r) => r.key));
    await ringBoards(pass.removed);
    return { swept: true, removed: pass.removed.length };
  } catch (err) {
    log("error", "file-sweep", { error: err instanceof Error ? err : String(err) });
    return { swept: false, removed: 0 };
  }
}

export type DueFiles = { files: number; bytes: number; tasks: number };

/**
 * What a pass would remove from one project now under `rules`: the files,
 * their bytes and the tasks they are on. It asks `isDue` of the same rows
 * the sweep reads, so the question Settings asks names what goes.
 */
export async function dueFiles(
  projectId: string,
  rules: FileRetention,
  now: Date = new Date(),
): Promise<DueFiles> {
  const rows = await db
    .select({
      mime: attachments.mime,
      size: attachments.size,
      taskId: attachments.taskId,
      archivedAt: tasks.archivedAt,
    })
    .from(attachments)
    .innerJoin(tasks, eq(tasks.id, attachments.taskId))
    .where(
      and(
        eq(attachments.projectId, projectId),
        isNotNull(attachments.readyAt),
        isNull(attachments.removedAt),
        isNull(tasks.deletedAt),
        lt(tasks.archivedAt, new Date(now.getTime() - RETENTION_MIN_DAYS * DAY_MS)),
      ),
    );
  const due = rows.filter((r) => isDue(r, r.archivedAt, rules, now.getTime()));
  return {
    files: due.length,
    bytes: due.reduce((sum, r) => sum + r.size, 0),
    tasks: new Set(due.map((r) => r.taskId)).size,
  };
}

/** Every object, each on its own: one that will not go is logged and left. */
async function removeAll(keys: string[]): Promise<void> {
  if (!keys.length) return;
  const { removeObject } = await import("./storage");
  await Promise.allSettled(
    keys.map((key) =>
      removeObject(key).catch((err: unknown) => {
        log("error", "bucket-remove", { key, error: err instanceof Error ? err : String(err) });
      }),
    ),
  );
}

/** A doorbell for each task, so an open board draws the quiet line. */
async function ringBoards(removed: Removed[]): Promise<void> {
  if (!removed.length) return;
  const { broadcast } = await import("./api");
  const seen = new Set<string>();
  for (const row of removed) {
    if (seen.has(row.taskId)) continue;
    seen.add(row.taskId);
    await broadcast({ projectId: row.projectId, scope: "task", taskId: row.taskId }).catch(
      () => {},
    );
  }
}

/**
 * Starts the hourly sweep in this process. The first pass comes a few
 * minutes after the start, so a deploy does not sweep on every boot at once.
 * `USHABTI_FILE_SWEEP_MS` makes it more often, for the end to end tests.
 */
export function startFileSweep(): () => void {
  const asked = Number(process.env.USHABTI_FILE_SWEEP_MS);
  const every = Number.isFinite(asked) && asked >= 1000 ? asked : SWEEP_EVERY_MS;
  let running = false;
  const pass = async () => {
    // A pass that outlasts the hour is not joined by a second one here.
    if (running) return;
    running = true;
    try {
      await sweepFiles();
    } finally {
      running = false;
    }
  };
  const first = setTimeout(() => void pass(), Math.min(every, 5 * 60 * 1000));
  const timer = setInterval(() => void pass(), every);
  first.unref();
  timer.unref();
  return () => {
    clearTimeout(first);
    clearInterval(timer);
  };
}
