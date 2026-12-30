import { sql } from "drizzle-orm";
import { db } from "@/db";
import { comments } from "@/db/schema";
import { body, broadcast, clientIdOf, json, route, str } from "@/lib/api";
import { logActivityIn } from "@/lib/activity";
import { touchTasks } from "@/lib/queries";
import { viaFor } from "@/lib/via";
import { MAX_COMMENT } from "@/lib/limits";
import { openTask } from "@/lib/open-route";
import { lockTasks } from "@/lib/task-locks";

type Ctx = { params: Promise<{ taskId: string }> };

export const POST = route<Ctx>(async (req, ctx) => {
  const { taskId } = await ctx.params;
  const { projectId, user } = await openTask(taskId);

  const input = await body<{ body?: string }>(req);
  const text = str(input.body, "Comment", { max: MAX_COMMENT });

  const { comment, ring } = await db.transaction(async (tx) => {
    /* The task's row before the clock, as a run's report takes it, so the
       moment is read under the row and the comment comes with exactly one
       report (`readSaid` in src/lib/run-said.ts). */
    await lockTasks(tx, [taskId]);
    const [comment] = await tx
      .insert(comments)
      .values({
        taskId,
        authorId: user.id,
        body: text,
        viaTokenId: viaFor(user.id),
        createdAt: sql`clock_timestamp()`,
      })
      .returning();
    await touchTasks([taskId], tx);
    // The id lets an agent reading the feed find the words it was addressed in.
    const ring = await logActivityIn(tx, [
      { projectId, taskId, actorId: user.id, kind: "comment", data: { commentId: comment.id } },
    ]);
    return { comment, ring };
  });
  await ring();
  await broadcast({ projectId, scope: "task", taskId, clientId: clientIdOf(req) });
  const { viaTokenId: _via, ...written } = comment;
  return json(
    {
      comment: {
        ...written,
        via: user.personalTokenName ?? null,
        author: {
          id: user.id,
          name: user.name,
          color: user.color,
          emoji: user.emoji,
          kind: user.kind,
        },
      },
    },
    201,
  );
});
