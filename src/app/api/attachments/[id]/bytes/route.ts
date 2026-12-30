import { HttpError } from "@/lib/auth";
import { json, route } from "@/lib/api";
import { FILE_IS_READY, whileUnready } from "@/lib/attachment-rows";
import { takeUpload } from "@/lib/storage";
import { openFile } from "@/lib/open-route";

type Ctx = { params: Promise<{ id: string }> };

/**
 * The uploader sends the raw bytes here, when the store's upload address is a
 * path on the board. It takes what `ready` takes, a session or a token of the
 * one who asked for the upload, and it only stores: `ready` still checks.
 */
export const PUT = route<Ctx>(async (req, ctx) => {
  const { row, user } = await openFile((await ctx.params).id);
  if (row.uploaderId !== user.id) {
    throw new HttpError(403, "Only the uploader can send the bytes of a file.");
  }
  if (row.readyAt) throw new HttpError(409, FILE_IS_READY);

  await takeUpload(row, req, (put) => whileUnready(row.id, put));
  return json({ ok: true });
});
