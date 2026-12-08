/**
 * The line a removed file reads as. The board took the bytes away and kept
 * the row, so the markdown that names the file still finds it, and the box,
 * the page and the strip all draw these words in its place: never a broken
 * image or a black player.
 */

import { isImage, isInline } from "./attachments";
import { shortDay } from "./board";

const DAY_MS = 24 * 60 * 60 * 1000;

/** What a file needs to read as removed. */
type Removable = { name: string; mime: string; removedAt: string | null };

/**
 * "▶ bug-repro.mov — removed 30 days after archive (12 Jan)", or null for a
 * file that is there. The days count from the task's archive; a task that is
 * not archived, or came back after, says only the day.
 */
export function removedLine(
  file: Removable,
  archivedAt: string | null,
  timeZone: string,
  now: number = Date.now(),
): string | null {
  if (!file.removedAt) return null;
  const glyph = isImage(file.mime) ? "▣" : isInline(file.mime) ? "▶" : "▤";
  const day = shortDay(file.removedAt, timeZone, now);
  const gap = archivedAt
    ? Math.floor((Date.parse(file.removedAt) - Date.parse(archivedAt)) / DAY_MS)
    : -1;
  const when =
    gap < 0
      ? `removed on ${day}`
      : `removed ${gap} ${gap === 1 ? "day" : "days"} after archive (${day})`;
  return `${glyph} ${file.name} — ${when}`;
}

/** The task's files, each with the line it reads as when it is gone. */
export function withRemoved<T extends Removable>(
  files: readonly T[],
  archivedAt: string | null,
  timeZone: string,
): Array<T & { removed: string | null }> {
  return files.map((file) => ({ ...file, removed: removedLine(file, archivedAt, timeZone) }));
}
