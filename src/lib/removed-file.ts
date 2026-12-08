/**
 * The line a removed file reads as. The board took the bytes away and kept
 * the row, so the markdown that names the file still finds it, and the box,
 * the page and the strip all draw these words in its place: never a broken
 * image or a black player.
 */

import { isImage, isInline } from "./attachments";
import { shortDay } from "./board";
import { FILE_KIND_WORDS, FILE_KINDS, fileKindOf, type FileRetention } from "./file-retention";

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

/**
 * "Videos on this task are removed on 7 Jan.", said once above an archived
 * task's files, or null when none of them is going. Each kind present goes on
 * its own day, the archive plus its rule's days, which is when `isDue` turns.
 * A day already past says the next pass instead, since the sweep is hourly.
 */
export function goingLine(
  files: readonly Removable[],
  archivedAt: string | null,
  rules: FileRetention,
  timeZone: string,
  now: number = Date.now(),
): string | null {
  if (!archivedAt) return null;
  const parts: string[] = [];
  for (const kind of FILE_KINDS) {
    const rule = rules[kind];
    if (rule === "keep") continue;
    if (!files.some((f) => !f.removedAt && fileKindOf(f.mime) === kind)) continue;
    const at = Date.parse(archivedAt) + rule * DAY_MS;
    const when =
      at <= now ? "within the hour" : `on ${shortDay(new Date(at).toISOString(), timeZone, now)}`;
    const words = FILE_KIND_WORDS[kind];
    parts.push(
      parts.length === 0
        ? `${words} on this task are removed ${when}`
        : `${words.toLowerCase()} ${when}`,
    );
  }
  return parts.length ? `${parts.join(", ")}.` : null;
}
