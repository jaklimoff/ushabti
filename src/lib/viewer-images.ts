/**
 * The images the viewer steps through, in the order a person meets them on
 * the panel: the description, then the comments, then the files strip. A
 * file counts once, where it first appears. Only an image file of the task
 * itself is here: an outside address is no file of this board.
 */

import { isImage } from "./attachments";
import { attachmentIdOf } from "./uploads";

export type ViewerImage = { id: string; name: string; url: string };

type File = { id: string; name: string; mime: string; url: string };

/* `![words](address)`, the address possibly in angle brackets, or the
   `<img src>` a sized image is written as. */
const IMAGE = /!\[[^\]]*\]\(\s*<?([^\s)>]+)|<img\b[^>]*?\ssrc\s*=\s*["']?([^"'\s>]+)/gi;

export function viewerImages(
  description: string,
  comments: readonly string[],
  files: readonly File[],
): ViewerImage[] {
  const byId = new Map<string, File>();
  for (const f of files) if (isImage(f.mime)) byId.set(f.id.toLowerCase(), f);
  const out: ViewerImage[] = [];
  const seen = new Set<string>();
  const take = (id: string) => {
    const file = byId.get(id.toLowerCase());
    if (!file || seen.has(file.id)) return;
    seen.add(file.id);
    out.push({ id: file.id, name: file.name, url: file.url });
  };
  for (const text of [description, ...comments])
    for (const m of text.matchAll(IMAGE)) {
      const id = attachmentIdOf(m[1] ?? m[2]);
      if (id) take(id);
    }
  for (const f of files) take(f.id);
  return out;
}
