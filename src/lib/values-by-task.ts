import type { TaskValue } from "./types";

/** Stored values, one bag a task, keyed by property. */
export function valuesByTask(
  rows: readonly { taskId: string; propertyId: string; value: unknown }[],
): Map<string, Record<string, TaskValue>> {
  const out = new Map<string, Record<string, TaskValue>>();
  for (const { taskId, propertyId, value } of rows) {
    const bag = out.get(taskId) ?? {};
    bag[propertyId] = value as TaskValue;
    out.set(taskId, bag);
  }
  return out;
}
