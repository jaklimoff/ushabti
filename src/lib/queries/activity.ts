import "server-only";
import { byPos } from "@/lib/order";
import { and, asc, eq, gt, gte, isNotNull, isNull, or, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  activity,
  checklistItems,
  comments,
  personalTokens,
  projects,
  properties,
  propertyOptions,
  taskValues,
  tasks,
  users,
  views,
} from "@/db/schema";
import { readId } from "../api";
import { HttpError } from "../auth";
import { GROUPABLE_TYPES, isSelect } from "../types";
import type { ActivityFeedEntryDTO, PropertyType, ViewKind } from "../types";
import { type Tx } from "./rank-locks";

/**
 * A project's activity after a moment, oldest first, for an agent that reads
 * what the stream rang about. The time index makes this one range scan.
 *
 * One write stamps all its lines with one moment, so a moment alone cannot
 * say where a page ended: a burst longer than a page would be read from its
 * start for ever. `afterId` names the last line read, and the lines of that
 * same millisecond after it in id order come next. It compares the
 * millisecond rather than the stamp because the stamp goes out as an ISO
 * string, and rows older than the webhooks carry microseconds.
 */
export async function loadActivityFeed(
  projectId: string,
  after: Date,
  limit: number,
  afterId: string | null = null,
): Promise<ActivityFeedEntryDTO[]> {
  const past = afterId
    ? and(
        gte(activity.createdAt, after),
        or(gte(activity.createdAt, new Date(after.getTime() + 1)), gt(activity.id, afterId)),
      )
    : gt(activity.createdAt, after);
  const rows = await db
    .select({
      id: activity.id,
      kind: activity.kind,
      taskId: activity.taskId,
      taskNumber: tasks.number,
      projectKey: projects.key,
      data: activity.data,
      createdAt: activity.createdAt,
      via: personalTokens.name,
      actorId: users.id,
      actorName: users.name,
      actorKind: users.kind,
    })
    .from(activity)
    .innerJoin(projects, eq(projects.id, activity.projectId))
    .leftJoin(tasks, eq(tasks.id, activity.taskId))
    .leftJoin(users, eq(users.id, activity.actorId))
    .leftJoin(personalTokens, eq(personalTokens.id, activity.viaTokenId))
    .where(and(eq(activity.projectId, projectId), past))
    .orderBy(asc(activity.createdAt), asc(activity.id))
    .limit(limit);

  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    taskId: r.taskId,
    taskKey: r.taskNumber === null ? null : `${r.projectKey}-${r.taskNumber}`,
    data: (r.data ?? {}) as Record<string, unknown>,
    createdAt: r.createdAt.toISOString(),
    via: r.via,
    actor: r.actorId
      ? {
          id: r.actorId,
          name: r.actorName ?? "",
          kind: r.actorKind === "agent" ? "agent" : "human",
        }
      : null,
  }));
}

/**
 * The project one task is in, or null when there is no such task to see.
 *
 * Every task route starts here, so this is the one place a deleted task turns
 * into a `404`. That is what delete means to whoever holds the id: the task is
 * gone, its values, its checklist, its comments and its runs answer nothing,
 * and no route has to remember the rule for itself.
 *
 * Put back is the one exception, and it asks below.
 */
export async function taskProjectId(taskId: string): Promise<string | null> {
  readId(taskId, "task");
  const [row] = await db
    .select({ projectId: tasks.projectId })
    .from(tasks)
    .where(and(eq(tasks.id, taskId), isNull(tasks.deletedAt)))
    .limit(1);
  return row?.projectId ?? null;
}

/**
 * The same question for the one route that has to see a deleted task.
 *
 * Put back is the way out of the drawer, so it must find what every other
 * route hides. It answers for a live task too, which is what makes a second
 * put back free: the update names the state it changes from and writes
 * nothing, exactly as a second archive does.
 */
export async function taskProjectIdEvenDeleted(taskId: string): Promise<string | null> {
  readId(taskId, "task");
  const [row] = await db
    .select({ projectId: tasks.projectId })
    .from(tasks)
    .where(eq(tasks.id, taskId))
    .limit(1);
  return row?.projectId ?? null;
}

export async function propertyProjectId(propertyId: string): Promise<string | null> {
  readId(propertyId, "property");
  const [row] = await db
    .select({ projectId: properties.projectId })
    .from(properties)
    .where(eq(properties.id, propertyId))
    .limit(1);
  return row?.projectId ?? null;
}

/**
 * The ids of the archived, not deleted tasks that hold one option, in board
 * order, so the panel a bar opens lists them as the board would. It matches
 * the value as `archivedUnderRows` does, so the list and the count agree.
 */
export async function archivedUnderOption(
  projectId: string,
  propertyId: string,
  optionId: string,
): Promise<string[]> {
  const rows = await db
    .select({ id: tasks.id })
    .from(taskValues)
    .innerJoin(tasks, eq(tasks.id, taskValues.taskId))
    .where(
      and(
        eq(tasks.projectId, projectId),
        eq(taskValues.propertyId, propertyId),
        isNotNull(tasks.archivedAt),
        isNull(tasks.deletedAt),
        sql`${taskValues.value} = to_jsonb(${optionId}::text)`,
      ),
    )
    .orderBy(byPos(tasks.position), asc(tasks.number));
  return rows.map((r) => r.id);
}

export async function optionPropertyId(optionId: string) {
  readId(optionId, "option");
  const [row] = await db
    .select({ propertyId: propertyOptions.propertyId, projectId: properties.projectId })
    .from(propertyOptions)
    .innerJoin(properties, eq(properties.id, propertyOptions.propertyId))
    .where(eq(propertyOptions.id, optionId))
    .limit(1);
  return row ?? null;
}

/**
 * The property a view may take its columns from, checked. Both view routes ask
 * the same question, and a board that groups by a text property has no columns
 * at all, so the answer is a refusal rather than an empty board.
 */
/**
 * The property a view may group by, checked. A roadmap draws a row per dated
 * option, and only a select option carries dates, so it takes a select alone.
 */
export async function groupPropertyId(
  projectId: string,
  propertyId: string,
  kind: ViewKind = "board",
  tx?: Tx,
): Promise<string> {
  readId(propertyId, "property");
  const [prop] = await (tx ?? db)
    .select({ id: properties.id, type: properties.type, projectId: properties.projectId })
    .from(properties)
    .where(eq(properties.id, propertyId))
    .limit(1);
  if (!prop || prop.projectId !== projectId)
    throw new HttpError(400, "That property is not in this project.");
  if (!GROUPABLE_TYPES.includes(prop.type as PropertyType)) {
    throw new HttpError(
      400,
      "A view can only group by a select, iteration, person or checkbox property.",
    );
  }
  if (kind === "roadmap" && !isSelect(prop.type))
    throw new HttpError(400, "A roadmap draws the options of a select property.");
  return prop.id;
}

export async function viewProjectId(viewId: string): Promise<string | null> {
  readId(viewId, "view");
  const [row] = await db
    .select({ projectId: views.projectId })
    .from(views)
    .where(eq(views.id, viewId))
    .limit(1);
  return row?.projectId ?? null;
}

export async function checklistTaskId(itemId: string): Promise<string | null> {
  readId(itemId, "checklist item");
  const [row] = await db
    .select({ taskId: checklistItems.taskId })
    .from(checklistItems)
    .where(eq(checklistItems.id, itemId))
    .limit(1);
  return row?.taskId ?? null;
}

export async function commentRow(commentId: string) {
  readId(commentId, "comment");
  const [row] = await db
    .select({
      id: comments.id,
      taskId: comments.taskId,
      authorId: comments.authorId,
      byProject: comments.byProject,
      body: comments.body,
      createdAt: comments.createdAt,
      editedAt: comments.editedAt,
    })
    .from(comments)
    .where(eq(comments.id, commentId))
    .limit(1);
  return row ?? null;
}
