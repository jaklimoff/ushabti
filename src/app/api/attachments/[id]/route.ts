import { HttpError } from "@/lib/auth";
import { clientIdOf, json, route } from "@/lib/api";
import { db } from "@/db";
import { deleteRow } from "@/lib/attachment-rows";
import { canManage } from "@/lib/roles";
import { answerRead, removeFile } from "@/lib/storage";
import { log } from "@/lib/log";
import { requestId } from "@/lib/via";
import { openFile } from "@/lib/open-route";
import { fileLine } from "@/lib/file-line";

type Ctx = { params: Promise<{ id: string }> };

/**
 * The one way to read a file. The store is private, so the access rule is
 * this route and `guard()`: a member of the file's project, or a token for
 * it, gets the answer the store gives. The link on the board is this route,
 * so it never goes stale and never opens to a stranger.
 */
export const GET = route<Ctx>(async (req, ctx) => {
  const { row } = await openFile((await ctx.params).id);
  if (!row.readyAt) throw new HttpError(404, "File not found.");
  if (row.removedAt) throw new HttpError(410, `${row.name} was removed from this board.`);

  return answerRead(row, req);
});

/** The uploader takes a file back; the owner or an admin takes anybody's. */
export const DELETE = route<Ctx>(async (req, ctx) => {
  const { row, user, membership } = await openFile((await ctx.params).id);
  if (row.uploaderId !== user.id && (user.kind !== "human" || !canManage(membership.role))) {
    throw new HttpError(403, "You can only delete files you added.");
  }

  /* The row goes first, so nothing can reach the object while it goes. The
     row, the touch and the line commit together, the line last. The store
     is called only after the commit, and nothing waits for it: a slow
     store must hold neither a transaction nor the ring. An object that
     will not go is left behind with nothing pointing at it. */
  const { gone, ring } = await db.transaction(async (tx) => {
    const deleted = await deleteRow(row.id, tx);
    // An upload nobody confirmed was never on the feed, so its removal is not either.
    if (!deleted || !row.readyAt) return { gone: deleted, ring: async () => {} };
    return { gone: deleted, ring: await fileLine(tx, row, user.id, "removed", clientIdOf(req)) };
  });
  if (!gone) throw new HttpError(404, "File not found.");
  /* Nothing reaches the object now, so the ring does not wait on the
     store, which may take its whole budget to answer. */
  const asked = requestId();
  void removeFile(row.key).catch((err) => {
    log("error", "attachment-remove", {
      id: asked,
      key: row.key,
      error: err instanceof Error ? err : String(err),
    });
  });

  await ring();
  return json({ ok: true });
});
