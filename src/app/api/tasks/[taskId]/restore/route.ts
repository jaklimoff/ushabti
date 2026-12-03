import { and, eq, isNotNull } from "drizzle-orm";
import { taskLinks, tasks } from "@/db/schema";
import { logActivityIn } from "@/lib/activity";
import { HttpError } from "@/lib/auth";
import { broadcast, clientIdOf, guard, json, mayOnly, route } from "@/lib/api";
import { deletedLine } from "@/lib/deleted";
import { dropHidden, lockTasks } from "@/lib/hidden";
import { brokenParts, PARENT } from "@/lib/links";
import { projectLinks, taskCards, taskProjectIdEvenDeleted, withProjectLock } from "@/lib/queries";

type Ctx = { params: Promise<{ taskId: string }> };

/**
 * Puts a deleted task back, whole.
 *
 * It is the one route that may see a deleted task, which is why it asks the
 * project a different way: every other task route reads `taskProjectId` and
 * answers `404` for one. A task past its window is not here to find, because
 * the sweep took it; there is nothing to say about that beyond `404`.
 *
 * It is a member's call, an agent's as much as a person's, exactly as delete
 * is. A delete is content, not the shape of the board.
 *
 * It says what the task should be, not what to do to it, so a retry is free.
 * The update names the state it changes from, so putting back a task that is
 * already back writes no second line and rings nothing — the same rule the
 * archive pair obeys.
 *
 * A task deleted while it was archived comes back archived. `archivedAt` is
 * never touched here: the two marks are separate answers to separate
 * questions, and a put back undoes the delete and nothing else.
 */
export const POST = route<Ctx>(async (req, ctx) => {
  const { taskId } = await ctx.params;
  const projectId = await taskProjectIdEvenDeleted(taskId);
  if (!projectId) throw new HttpError(404, "Task not found.");
  const { user, membership } = await guard(projectId);
  mayOnly(user, membership, "delete");

  /* The task keeps its rank and its key, so it comes back where it was and
     as what it was. `taskCounter` was never touched. */
  /* Under the project lock, because a parent row of the task may have to go
     with it: while it was deleted its rows refused nothing, so its parent may
     have become a part, or one of its parts may have got parts. */
  const ring = await withProjectLock(projectId, async (tx) => {
    /* The row is held before it is read, and read again here, so a sweep
       that took it while this call waited answers as a task past its window
       does. The sweep skips a row this holds, so it cannot take it after. */
    await lockTasks(tx, [taskId]);
    const [held] = await tx
      .select({ id: tasks.id })
      .from(tasks)
      .where(eq(tasks.id, taskId))
      .limit(1);
    if (!held) throw new HttpError(404, "Task not found.");
    const [row] = await tx
      .update(tasks)
      .set({ deletedAt: null, updatedAt: new Date() })
      .where(and(eq(tasks.id, taskId), isNotNull(tasks.deletedAt)))
      .returning({ title: tasks.title, number: tasks.number });
    if (!row) return null;

    const edges = await projectLinks(projectId, tx, PARENT);
    const cards = await taskCards([...new Set(edges.flatMap((e) => [e.fromId, e.toId]))], tx);
    const live = edges.filter((e) => !cards.get(e.fromId)?.gone && !cards.get(e.toId)?.gone);
    const dropped = brokenParts(live, taskId);
    for (const e of dropped) {
      await tx
        .delete(taskLinks)
        .where(
          and(
            eq(taskLinks.fromId, e.fromId),
            eq(taskLinks.toId, e.toId),
            eq(taskLinks.kind, PARENT),
          ),
        );
    }

    /* The put back is its own call, so it stamps its own moment and reads
       before the parts it let go: in one call the random id would decide. */
    const restored = await logActivityIn(tx, [
      {
        projectId,
        actorId: user.id,
        kind: "deleted",
        data: deletedLine({
          action: "restored",
          key: `${membership.projectKey}-${row.number}`,
          title: row.title,
          goesAt: null,
        }),
      },
    ]);
    /* A rule written while the task was deleted skipped it, so the values
       it no longer shows go as it comes back. A part that left its parent
       says so on the part, as an unparent does. The task is already held,
       so nothing in here waits on a lock after the first line. */
    const hidden = await dropHidden(tx, {
      projectId,
      taskIds: [taskId],
      actorId: user.id,
      before: dropped.map((e) => ({
        projectId,
        taskId: e.toId,
        actorId: user.id,
        kind: "link",
        data: { action: "unparented", parentKey: cards.get(e.fromId)?.key ?? "" },
      })),
    });
    return async () => {
      await restored();
      await hidden.ring();
    };
  });

  if (ring) {
    await ring();
    await broadcast({ projectId, scope: "board", clientId: clientIdOf(req) });
  }

  return json({ ok: true });
});
