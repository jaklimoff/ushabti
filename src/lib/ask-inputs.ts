import "server-only";
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { activity, projectMembers, properties, taskValues, users } from "@/db/schema";
import type { AskInputs } from "./ask-mail";
import { byPos } from "./order";

/**
 * What `askedOf` reads of one task, from the rows. Ask mail reads it after
 * the delay and the feed reads it as the run starts to wait, through the same
 * function, so the two answers come from the same rows.
 */
export async function readAskInputs(
  projectId: string,
  taskId: string,
  q: Pick<typeof db, "select"> = db,
): Promise<AskInputs> {
  const props = await q
    .select({ id: properties.id, type: properties.type })
    .from(properties)
    .where(eq(properties.projectId, projectId))
    .orderBy(byPos(properties.position));
  const valueRows = await q
    .select({ propertyId: taskValues.propertyId, value: taskValues.value })
    .from(taskValues)
    .where(eq(taskValues.taskId, taskId));
  const members = await q
    .select({
      id: users.id,
      kind: users.kind,
      role: projectMembers.role,
      email: users.email,
      askMail: users.askMail,
    })
    .from(projectMembers)
    .innerJoin(users, eq(users.id, projectMembers.userId))
    .where(eq(projectMembers.projectId, projectId));
  /* Who changed the task or commented on it. A comment writes a line in the
     feed too, so the feed answers both. Newest first; `askedOf` skips an
     agent and anybody who has left. */
  const touchRows = await q
    .select({ actorId: activity.actorId })
    .from(activity)
    .innerJoin(users, eq(users.id, activity.actorId))
    .where(and(eq(activity.taskId, taskId), eq(users.kind, "human")))
    .orderBy(desc(activity.createdAt))
    .limit(50);

  const values: Record<string, unknown> = {};
  for (const row of valueRows) values[row.propertyId] = row.value;
  return {
    properties: props,
    values,
    members,
    touchers: touchRows.map((r) => r.actorId).filter((id): id is string => !!id),
  };
}
