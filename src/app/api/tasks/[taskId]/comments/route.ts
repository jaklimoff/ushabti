import { db } from "@/db";
import { comments } from "@/db/schema";
import { HttpError } from "@/lib/auth";
import { body, broadcast, clientIdOf, guard, json, route, str } from "@/lib/api";
import { logActivityIn } from "@/lib/activity";
import { taskProjectId, touchTasks } from "@/lib/queries";
import { viaFor } from "@/lib/via";
import { MAX_COMMENT } from "@/lib/limits";

type Ctx = { params: Promise<{ taskId: string }> };

export const POST = route<Ctx>(async (req, ctx) => {
  const { taskId } = await ctx.params;
  const projectId = await taskProjectId(taskId);
  if (!projectId) throw new HttpError(404, "Task not found.");
  const { user } = await guard(projectId);

  const input = await body<{ body?: string }>(req);
  const text = str(input.body, "Comment", { max: MAX_COMMENT });

  const { comment, ring } = await db.transaction(async (tx) => {
    const [comment] = await tx
      .insert(comments)
      .values({ taskId, authorId: user.id, body: text, viaTokenId: viaFor(user.id) })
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
