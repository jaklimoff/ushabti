import { HttpError } from "@/lib/auth";
import { body, json, route } from "@/lib/api";
import { insertAttachment, listReady, toAttachmentDTO } from "@/lib/attachment-rows";
import { attachmentConfig, ATTACHMENTS_OFF, objectKey, readUploadAsk } from "@/lib/attachments";
import { uploadTarget } from "@/lib/storage";
import { openTask } from "@/lib/open-route";

type Ctx = { params: Promise<{ taskId: string }> };

/** The ready files of a task, newest first. */
export const GET = route<Ctx>(async (_req, ctx) => {
  if (!attachmentConfig().on) throw new HttpError(503, ATTACHMENTS_OFF);
  const { taskId } = await ctx.params;
  await openTask(taskId);
  const rows = await listReady(taskId);
  return json({ attachments: rows.map(toAttachmentDTO) });
});

/**
 * The first of the two calls an upload is. It writes the row, not yet ready,
 * and hands back where the store takes this file, with this mime and length.
 * Nothing is written to the feed until the bytes are there.
 */
export const POST = route<Ctx>(async (req, ctx) => {
  const config = attachmentConfig();
  if (!config.on) throw new HttpError(503, ATTACHMENTS_OFF);
  const { taskId } = await ctx.params;
  const { projectId, user } = await openTask(taskId);

  const ask = readUploadAsk(await body(req), config);
  if ("error" in ask) throw new HttpError(400, ask.error);

  const id = crypto.randomUUID();
  const row = await insertAttachment({
    id,
    projectId,
    taskId,
    uploaderId: user.id,
    key: objectKey(projectId, id),
    name: ask.name,
    mime: ask.mime,
    size: ask.size,
  });
  const target = await uploadTarget(row);
  return json({ id, uploadUrl: target.url, headers: target.headers }, 201);
});
