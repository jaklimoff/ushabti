import "server-only";
import { guard } from "./api";
import { HttpError } from "./auth";
import { attachmentRow } from "./attachment-rows";
import { attachmentsOn, ATTACHMENTS_OFF } from "./attachments";
import {
  commentRow,
  optionPropertyId,
  propertyProjectId,
  taskProjectId,
  taskProjectIdEvenDeleted,
  viewProjectId,
} from "./queries";

type Opened = Awaited<ReturnType<typeof guard>> & { projectId: string };

/**
 * How a route about one thing opens: find its project, answer 404 when there
 * is none, then guard. `hidden` turns a refusal into the same 404, so the
 * answer does not say the thing exists in a project the caller cannot open.
 */
async function open(projectId: string | null, missing: string, hidden = false): Promise<Opened> {
  if (!projectId) throw new HttpError(404, missing);
  try {
    return { projectId, ...(await guard(projectId)) };
  } catch (err) {
    if (hidden && err instanceof HttpError && err.status === 403) {
      throw new HttpError(404, missing);
    }
    throw err;
  }
}

const TASK_GONE = "Task not found.";

export async function openTask(taskId: string, { hidden = false } = {}): Promise<Opened> {
  return open(await taskProjectId(taskId), TASK_GONE, hidden);
}

/** For put back, the one route that has to see a deleted task. */
export async function openTaskEvenDeleted(taskId: string): Promise<Opened> {
  return open(await taskProjectIdEvenDeleted(taskId), TASK_GONE);
}

export async function openProperty(propertyId: string): Promise<Opened> {
  return open(await propertyProjectId(propertyId), "Property not found.");
}

export async function openView(viewId: string): Promise<Opened> {
  return open(await viewProjectId(viewId), "View not found.");
}

export async function openOption(optionId: string): Promise<Opened & { propertyId: string }> {
  const owner = await optionPropertyId(optionId);
  const opened = await open(owner?.projectId ?? null, "Option not found.");
  return { ...opened, propertyId: owner!.propertyId };
}

/** A comment is found through its task, so a deleted task's comment is not found either. */
export async function openComment(commentId: string) {
  const row = await commentRow(commentId);
  const missing = "Comment not found.";
  if (!row) throw new HttpError(404, missing);
  return { row, ...(await open(await taskProjectId(row.taskId), missing)) };
}

/** A file, on a server that has a file store. */
export async function openFile(id: string) {
  if (!attachmentsOn()) throw new HttpError(503, ATTACHMENTS_OFF);
  const row = await attachmentRow(id);
  const opened = await open(row?.projectId ?? null, "File not found.");
  return { row: row!, ...opened };
}
