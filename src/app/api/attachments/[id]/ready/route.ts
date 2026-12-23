import { HttpError } from "@/lib/auth";
import { clientIdOf, json, route } from "@/lib/api";
import { db } from "@/db";
import { markReady, toAttachmentDTO } from "@/lib/attachment-rows";
import { IMAGE_HEAD_BYTES, imageSize, sideTooLong, SIZED_IMAGES } from "@/lib/attachments";
import { headObject, readHead } from "@/lib/storage";
import { openFile } from "@/lib/open-route";
import { fileLine } from "@/lib/file-line";

type Ctx = { params: Promise<{ id: string }> };

/**
 * The uploader says the bytes are there. The bucket is asked rather than
 * believed: the object must hold the length and the mime the row promised,
 * and an image must be the image its mime names, or it stays not ready and
 * the sweep takes it.
 */
export const POST = route<Ctx>(async (req, ctx) => {
  const { row, user } = await openFile((await ctx.params).id);
  if (row.uploaderId !== user.id) throw new HttpError(403, "Only the uploader can confirm a file.");
  if (row.readyAt) return json({ attachment: toAttachmentDTO(row) });

  const head = await headObject(row.key);
  if (!head) throw new HttpError(409, "The bucket holds no file for this upload yet.");
  if (head.size !== row.size) {
    throw new HttpError(409, `The file is ${head.size} bytes, but the upload said ${row.size}.`);
  }
  if (head.mime !== row.mime) {
    throw new HttpError(
      409,
      `The file is ${head.mime || "untyped"}, but the upload said ${row.mime}.`,
    );
  }

  let size: { width: number | null; height: number | null } = { width: null, height: null };
  if (SIZED_IMAGES.includes(row.mime)) {
    const read = imageSize(row.mime, await readHead(row.key, IMAGE_HEAD_BYTES));
    if (!read) throw new HttpError(422, `The file is not a ${row.mime} image.`);
    if (sideTooLong(read))
      throw new HttpError(400, "The image says it is larger than any image can be.");
    size = read;
  }

  /* The mark, the touch and the line commit together, the line last, and
     the webhooks ring after the commit. */
  const { ready, ring } = await db.transaction(async (tx) => {
    const marked = await markReady(row.id, size, tx);
    if (!marked) return { ready: null, ring: async () => {} };
    return { ready: marked, ring: await fileLine(tx, row, user.id, "added", clientIdOf(req)) };
  });
  if (!ready) throw new HttpError(404, "File not found.");
  await ring();
  return json({ attachment: toAttachmentDTO(ready) });
});
