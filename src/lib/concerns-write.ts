import "server-only";
import { and, eq, inArray } from "drizzle-orm";
import {
  activityConcerns,
  comments,
  descriptionVersions,
  projectMembers,
  properties,
  taskFollowers,
  taskValues,
  tasks,
  users,
} from "@/db/schema";
import type { ActivityEntry } from "./activity";
import { batches } from "./batches";
import { readAskInputs } from "./ask-inputs";
import { askedOf } from "./ask-mail";
import { concernOf, type ConcernMember, type LineFacts } from "./concerns";
import type { Tx } from "./queries";

/**
 * The pointers and follows of the lines `logActivityIn` just wrote, in the
 * same transaction. This is the one place that reads what a line is about;
 * `concernOf` decides. A line of a kind that concerns nobody costs no query.
 */
export async function writeConcerns(
  tx: Tx,
  lines: { id: string; entry: ActivityEntry }[],
  at: Date,
): Promise<void> {
  const members = new Map<string, ConcernMember[]>();
  const membersOf = async (projectId: string) => {
    let found = members.get(projectId);
    if (!found) {
      found = await tx
        .select({ id: users.id, name: users.name, kind: users.kind })
        .from(projectMembers)
        .innerJoin(users, eq(users.id, projectMembers.userId))
        .where(eq(projectMembers.projectId, projectId));
      members.set(projectId, found);
    }
    return found;
  };

  const held = await peopleImported(tx, lines);
  const about: { id: string; entry: ActivityEntry; taskId: string; facts: LineFacts }[] = [];
  for (const { id, entry } of lines) {
    const taskId = entry.taskId;
    if (!taskId) continue;
    const facts =
      entry.kind === "import"
        ? held.has(taskId)
          ? { actorId: entry.actorId, followOnly: held.get(taskId) }
          : null
        : await factsOf(tx, entry, taskId);
    if (facts) about.push({ id, entry, taskId, facts });
  }
  if (!about.length) return;

  /* The followers of every task a line is about, in chunks rather than a
     read a line: an import of thousands of tasks would otherwise wait on
     thousands of statements under the project lock. The sets are kept here,
     so two lines about one task in one call agree on who follows it. */
  const taskIds = [...new Set(about.map((l) => l.taskId))];
  const followers = new Map(taskIds.map((id) => [id, new Set<string>()]));
  for (const chunk of batches(taskIds)) {
    const rows = await tx
      .select({ taskId: taskFollowers.taskId, userId: taskFollowers.userId })
      .from(taskFollowers)
      .where(inArray(taskFollowers.taskId, chunk));
    for (const row of rows) followers.get(row.taskId)?.add(row.userId);
  }

  const pointerRows: (typeof activityConcerns.$inferInsert)[] = [];
  const followRows: (typeof taskFollowers.$inferInsert)[] = [];
  for (const { id, entry, taskId, facts } of about) {
    const before = followers.get(taskId)!;
    const { pointers, follows } = concernOf(facts, await membersOf(entry.projectId), before);

    for (const [userId, reason] of pointers) pointerRows.push({ activityId: id, userId, reason });
    for (const [userId, reason] of follows) {
      if (before.has(userId)) continue;
      followRows.push({ taskId, userId, reason, createdAt: at });
      before.add(userId);
    }
  }

  for (const batch of batches(pointerRows)) await tx.insert(activityConcerns).values(batch);
  for (const batch of batches(followRows)) {
    await tx.insert(taskFollowers).values(batch).onConflictDoNothing();
  }
}

const str = (v: unknown) => (typeof v === "string" ? v : "");

/** What one line says about people, read from the rows; null when nothing. */
async function factsOf(tx: Tx, entry: ActivityEntry, taskId: string): Promise<LineFacts | null> {
  const d = entry.data ?? {};
  const actorId = entry.actorId;
  switch (entry.kind) {
    case "comment": {
      if (typeof d.commentId !== "string") return null;
      if (d.action !== undefined && d.action !== "edited") return null;
      const [row] = await tx
        .select({ body: comments.body })
        .from(comments)
        .where(eq(comments.id, d.commentId));
      if (!row) return null;
      if (d.action === "edited") {
        return { actorId, texts: [{ before: entry.was ?? row.body, after: row.body }] };
      }
      return { actorId, texts: [{ before: "", after: row.body }], commentPosted: true };
    }
    case "title":
      if (typeof d.from !== "string") return null;
      return { actorId, texts: [{ before: d.from, after: str(d.title) }] };
    case "description": {
      if (typeof d.versionId !== "string") return null;
      const [v] = await tx
        .select({ before: descriptionVersions.before, after: descriptionVersions.after })
        .from(descriptionVersions)
        .where(eq(descriptionVersions.id, d.versionId));
      return v ? { actorId, texts: [v] } : null;
    }
    case "created": {
      const [task] = await tx
        .select({ title: tasks.title, description: tasks.description })
        .from(tasks)
        .where(eq(tasks.id, taskId));
      const assigned = Array.isArray(d.assigneeIds)
        ? d.assigneeIds.filter((v): v is string => typeof v === "string")
        : [];
      return {
        actorId,
        texts: [
          { before: "", after: task?.title ?? "" },
          { before: "", after: task?.description ?? "" },
        ],
        assigned,
      };
    }
    case "value":
      /* The type, never the name. A line that left the value as it was
         carries no `from`, and one that took a person off names nobody. */
      if (d.type !== "person" || !("from" in d)) return null;
      if (typeof d.personId !== "string" || !d.personId) return null;
      return { actorId, assigned: [d.personId] };
    case "run": {
      if (d.action !== "waiting") return null;
      const asked = askedOf(await readAskInputs(entry.projectId, taskId, tx));
      return { actorId, asked: asked.map((m) => m.id) };
    }
    default:
      return null;
  }
}

/**
 * The people each imported task holds in a person value, in one read: an
 * import writes no pointers, and the people it sets on a task follow it.
 */
async function peopleImported(
  tx: Tx,
  lines: { entry: ActivityEntry }[],
): Promise<Map<string, string[]>> {
  const ids = lines
    .filter((l) => l.entry.kind === "import" && l.entry.taskId)
    .map((l) => l.entry.taskId as string);
  const held = new Map<string, string[]>();
  if (!ids.length) return held;
  const rows: { taskId: string; value: unknown }[] = [];
  for (const chunk of batches(ids)) {
    rows.push(
      ...(await tx
        .select({ taskId: taskValues.taskId, value: taskValues.value })
        .from(taskValues)
        .innerJoin(properties, eq(properties.id, taskValues.propertyId))
        .where(and(inArray(taskValues.taskId, chunk), eq(properties.type, "person")))),
    );
  }
  for (const row of rows) {
    if (typeof row.value !== "string" || !row.value) continue;
    held.set(row.taskId, [...(held.get(row.taskId) ?? []), row.value]);
  }
  return held;
}
