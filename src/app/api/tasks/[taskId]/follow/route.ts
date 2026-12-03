import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { taskFollowers } from "@/db/schema";
import { HttpError } from "@/lib/auth";
import { guard, humanOnly, json, route } from "@/lib/api";
import { taskProjectId } from "@/lib/queries";

type Ctx = { params: Promise<{ taskId: string }> };

/*
 * A person follows a task by hand, or stops. Both say what should be true, so
 * a retry is free. A follow moves one screen, the reader's Inbox, as a lens
 * does: it writes no line of the feed and rings no stream. An agent keeps the
 * feed and follows nothing, so both are a person's.
 */

async function reader(ctx: Ctx) {
  const { taskId } = await ctx.params;
  const projectId = await taskProjectId(taskId);
  if (!projectId) throw new HttpError(404, "Task not found.");
  const { user } = await guard(projectId);
  humanOnly(user);
  return { taskId, userId: user.id };
}

/* A follow already there keeps its reason and its moment. A new one starts
   now, so only lines written after it reach the Inbox. */
export const POST = route<Ctx>(async (_req, ctx) => {
  const { taskId, userId } = await reader(ctx);
  await db
    .insert(taskFollowers)
    .values({ taskId, userId, reason: "followed", createdAt: new Date() })
    .onConflictDoNothing();
  return json({ following: true });
});

/* The pointers already written stay: the Inbox keeps what it showed. */
export const DELETE = route<Ctx>(async (_req, ctx) => {
  const { taskId, userId } = await reader(ctx);
  await db
    .delete(taskFollowers)
    .where(and(eq(taskFollowers.taskId, taskId), eq(taskFollowers.userId, userId)));
  return json({ following: false });
});
