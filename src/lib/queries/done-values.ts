import "server-only";
import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { taskValues } from "@/db/schema";
import { type DoneWhen } from "../links";
import type { TaskValue } from "../types";

/** What these tasks hold for the one property the project calls done. */
export async function doneValues(
  ids: string[],
  doneWhen: DoneWhen | null,
): Promise<Map<string, TaskValue>> {
  if (!doneWhen || ids.length === 0) return new Map();
  const rows = await db
    .select({ taskId: taskValues.taskId, value: taskValues.value })
    .from(taskValues)
    .where(and(inArray(taskValues.taskId, ids), eq(taskValues.propertyId, doneWhen.propertyId)));
  return new Map(rows.map((r) => [r.taskId, r.value as TaskValue]));
}
