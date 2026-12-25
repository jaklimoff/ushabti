import "server-only";
import { logActivityIn, type Ring } from "./activity";
import { broadcast } from "./api";
import { touchTasks, type Tx } from "./queries";

/**
 * A file that came onto a task or left it: the task is touched and the feed
 * gets its line, in the caller's transaction. The answer rings the webhooks
 * and the board, and is called after the commit.
 */
export async function fileLine(
  tx: Tx,
  row: { id: string; name: string; projectId: string; taskId: string },
  actorId: string,
  action: "added" | "removed",
  clientId: string | undefined,
): Promise<Ring> {
  await touchTasks([row.taskId], tx);
  const rung = await logActivityIn(tx, [
    {
      projectId: row.projectId,
      taskId: row.taskId,
      actorId,
      kind: "attachment",
      data: { action, attachmentId: row.id, name: row.name },
    },
  ]);
  return async () => {
    await rung();
    await broadcast({ projectId: row.projectId, scope: "task", taskId: row.taskId, clientId });
  };
}
