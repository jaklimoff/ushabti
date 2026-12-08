"use client";

import { lazy, Suspense, useMemo, useState, type MouseEvent } from "react";
import { attachmentIdOf } from "@/lib/uploads";
import type { AttachmentDTO, CommentDTO } from "@/lib/types";
import { viewerImages } from "@/lib/viewer-images";

/* Its own chunk, fetched on the first click on an image. */
const ImageViewer = lazy(() => import("./ImageViewer"));

/** Marks the link of an image in the files strip, which opens the viewer too. */
export const VIEW_IMAGE = "data-view-image";

/**
 * The viewer of one task's images. The panel hands its clicks to `onClick`:
 * a plain click on an image of this task, in the description, a comment or
 * the files strip, opens it there. One with a key held, or a middle click,
 * stays the browser's, so the strip still opens a file in a new tab.
 */
export function useImageViewer(
  taskId: string,
  description: string,
  comments: readonly CommentDTO[] | undefined,
  files: readonly AttachmentDTO[] | undefined,
) {
  const images = useMemo(
    () =>
      viewerImages(
        description,
        (comments ?? []).map((c) => c.body),
        // A removed file has nothing to show.
        (files ?? []).filter((f) => !f.removedAt),
      ),
    [description, comments, files],
  );
  /* Tied to the task it opened on: another task in the panel shows none. */
  const [open, setOpen] = useState<{ taskId: string; id: string; from: HTMLElement | null } | null>(
    null,
  );

  const onClick = (e: MouseEvent) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const target = e.target as Element;
    const link = target.closest?.(`[${VIEW_IMAGE}]`);
    let id = link?.getAttribute(VIEW_IMAGE) ?? null;
    if (!id) {
      const img = target.closest?.("img");
      /* An image inside a link is that link's to open. */
      if (!img || img.closest("a")) return;
      id = attachmentIdOf(img.getAttribute("src") ?? "");
    }
    if (!id) return;
    const lower = id.toLowerCase();
    const found = images.find((i) => i.id.toLowerCase() === lower);
    if (!found) return;
    e.preventDefault();
    /* A press on an image in the box keeps the focus where it was. */
    const had = document.activeElement;
    const from = (link ??
      (had instanceof HTMLElement && had !== document.body ? had : null)) as HTMLElement | null;
    setOpen({ taskId, id: found.id, from });
  };

  const at = open && open.taskId === taskId ? images.findIndex((i) => i.id === open.id) : -1;

  const close = () => {
    const from = open?.from;
    setOpen(null);
    /* The focus goes back to what opened it: the strip's link, or whatever
       held it when the image was pressed. */
    if (from?.isConnected) from.focus({ preventScroll: true });
  };

  const node =
    at >= 0 ? (
      <Suspense fallback={null}>
        <ImageViewer key={open!.id} images={images} start={at} onClose={close} />
      </Suspense>
    ) : null;

  return { onClick, node };
}
