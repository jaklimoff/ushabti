import "server-only";
import { byPos } from "@/lib/order";
import { and, asc, eq } from "drizzle-orm";
import { db } from "@/db";
import {
  checklistItems,
  comments,
  personalTokens,
  projects,
  taskFollowers,
  taskValues,
  tasks,
  users,
} from "@/db/schema";
import { listReady, toAttachmentDTO } from "../attachment-rows";
import { attachmentsOn } from "../attachments";
import { countParts, isOver, readDoneWhen } from "../links";
import { loadTaskRuns } from "../runs";
import type { ChecklistItemDTO, CommentDTO, TaskDetailDTO, TaskLinkDTO, TaskValue } from "../types";
import { loadProperties } from "./views";
import { linkedTasks, pointersOf, readTaskActivity } from "./links";
import { doneValues } from "./done-values";

export async function loadTaskDetail(taskId: string): Promise<TaskDetailDTO | null> {
  const [row] = await db
    .select({
      id: tasks.id,
      number: tasks.number,
      title: tasks.title,
      description: tasks.description,
      position: tasks.position,
      createdAt: tasks.createdAt,
      updatedAt: tasks.updatedAt,
      archivedAt: tasks.archivedAt,
      projectId: tasks.projectId,
      projectKey: projects.key,
      doneWhen: projects.doneWhen,
      creatorId: users.id,
      creatorName: users.name,
      creatorColor: users.color,
      creatorEmoji: users.avatarEmoji,
      creatorKind: users.kind,
    })
    .from(tasks)
    .innerJoin(projects, eq(projects.id, tasks.projectId))
    .leftJoin(users, eq(users.id, tasks.createdBy))
    .where(eq(tasks.id, taskId))
    .limit(1);

  if (!row) return null;

  const [
    valueRows,
    checkRows,
    commentRows,
    activityRows,
    runs,
    waits,
    holds,
    above,
    parts,
    files,
    pointedBy,
    properties,
  ] = await Promise.all([
    db.select().from(taskValues).where(eq(taskValues.taskId, taskId)),
    db
      .select()
      .from(checklistItems)
      .where(eq(checklistItems.taskId, taskId))
      .orderBy(byPos(checklistItems.position)),
    db
      .select({
        id: comments.id,
        body: comments.body,
        createdAt: comments.createdAt,
        editedAt: comments.editedAt,
        byProject: comments.byProject,
        via: personalTokens.name,
        authorId: users.id,
        authorName: users.name,
        authorColor: users.color,
        authorEmoji: users.avatarEmoji,
        authorKind: users.kind,
      })
      .from(comments)
      .leftJoin(users, eq(users.id, comments.authorId))
      .leftJoin(personalTokens, eq(personalTokens.id, comments.viaTokenId))
      .where(eq(comments.taskId, taskId))
      .orderBy(asc(comments.createdAt)),
    readTaskActivity(taskId, null),
    loadTaskRuns(taskId),
    linkedTasks(taskId, "blockedBy"),
    linkedTasks(taskId, "blocks"),
    linkedTasks(taskId, "parent"),
    linkedTasks(taskId, "children"),
    attachmentsOn() ? listReady(taskId) : Promise.resolve([]),
    pointersOf(taskId, row.projectId),
    loadProperties(row.projectId),
  ]);

  /* Over is the project's word, read afresh: a property or an option that is
     gone falls back to archived. One read answers for both lists. */
  const doneWhen = readDoneWhen(row.doneWhen, properties);
  const heldValues = await doneValues(
    [...waits, ...holds, ...above, ...parts].map((t) => t.id),
    doneWhen,
  );
  const asLink = (t: (typeof waits)[number]): TaskLinkDTO => ({
    id: t.id,
    key: `${row.projectKey}-${t.number}`,
    title: t.title,
    over: isOver(
      {
        archivedAt: t.archivedAt ? t.archivedAt.toISOString() : null,
        values: doneWhen ? { [doneWhen.propertyId]: heldValues.get(t.id) ?? null } : {},
      },
      doneWhen,
    ),
  });
  const links = { blockedBy: waits.map(asLink), blocks: holds.map(asLink) };
  /* One parent at most: the write replaces it, so a second row is never there. */
  const parent = above.length ? asLink(above[0]) : null;
  const children = parts.map(asLink);

  const values: Record<string, TaskValue> = {};
  for (const v of valueRows) values[v.propertyId] = v.value as TaskValue;

  const checklist: ChecklistItemDTO[] = checkRows.map((c) => ({
    id: c.id,
    text: c.text,
    done: c.done,
    position: c.position,
  }));

  const commentList: CommentDTO[] = commentRows.map((c) => ({
    id: c.id,
    body: c.body,
    createdAt: c.createdAt.toISOString(),
    editedAt: c.editedAt?.toISOString() ?? null,
    byProject: c.byProject,
    via: c.via,
    author: c.authorId
      ? {
          id: c.authorId,
          name: c.authorName!,
          color: c.authorColor!,
          emoji: c.authorEmoji,
          kind: c.authorKind === "agent" ? "agent" : "human",
        }
      : null,
  }));

  return {
    id: row.id,
    number: row.number,
    key: `${row.projectKey}-${row.number}`,
    title: row.title,
    description: row.description,
    position: row.position,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    /* The detail answers for an archived task exactly as it does for a live
       one: the panel opens on a link, and a run that finished keeps its log. */
    archivedAt: row.archivedAt ? row.archivedAt.toISOString() : null,
    /* The account, not the membership: somebody who left made it all the same. */
    creator: row.creatorId
      ? {
          id: row.creatorId,
          name: row.creatorName!,
          color: row.creatorColor!,
          emoji: row.creatorEmoji,
          kind: row.creatorKind === "agent" ? "agent" : "human",
        }
      : null,
    values,
    checklistTotal: checklist.length,
    checklistDone: checklist.filter((c) => c.done).length,
    commentCount: commentList.length,
    blockedBy: links.blockedBy.filter((t) => !t.over).map((t) => t.key),
    parts: countParts(children),
    parentId: parent?.id ?? null,
    links,
    parent,
    children,
    pointedBy,
    checklist,
    comments: commentList,
    activity: activityRows.activity,
    activityMore: activityRows.more,
    run: runs.run,
    pastRuns: runs.pastRuns,
    pastRunsTotal: runs.pastRunsTotal,
    attachments: files.map(toAttachmentDTO),
    following: false,
  };
}

/** Whether one person follows one task. */
export async function followsTask(taskId: string, userId: string): Promise<boolean> {
  const [row] = await db
    .select({ taskId: taskFollowers.taskId })
    .from(taskFollowers)
    .where(and(eq(taskFollowers.taskId, taskId), eq(taskFollowers.userId, userId)))
    .limit(1);
  return Boolean(row);
}
