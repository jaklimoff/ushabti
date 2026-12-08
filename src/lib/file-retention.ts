import { isImage } from "@/lib/attachments";

/*
 * How long an archived task keeps its files, one rule per kind of file.
 *
 * The rules live in one jsonb on the project and are read afresh here, as a
 * filter is: a kind that is missing, a word the code does not know and a
 * number out of range all read as that kind's default. Nothing cleans the
 * column up, so this is the one reader, on the server and in the panel.
 */

/** The kinds a rule is about. The sweep asks `fileKindOf` which one a file is. */
export const FILE_KINDS = ["video", "image", "other"] as const;
export type FileKind = (typeof FILE_KINDS)[number];

/** "keep", or the whole days after the archive a file of that kind is removed. */
export type Retention = "keep" | number;
export type FileRetention = Record<FileKind, Retention>;

export const RETENTION_MIN_DAYS = 1;
export const RETENTION_MAX_DAYS = 3650;

/* Videos are what fills a bucket, so they go after a month unless somebody
   says otherwise. Everything else stays until somebody decides. */
export const DEFAULT_FILE_RETENTION: FileRetention = { video: 30, image: "keep", other: "keep" };

export const FILE_KIND_WORDS: Record<FileKind, string> = {
  video: "Videos",
  image: "Images",
  other: "Other files",
};

/**
 * Which kind a file is. A video is any `video/*`; an image is what `isImage`
 * says, so an SVG, which is served as a download, is another file.
 */
export function fileKindOf(mime: string): FileKind {
  if (mime.toLowerCase().startsWith("video/")) return "video";
  if (isImage(mime)) return "image";
  return "other";
}

/** One rule as given, or null when it is not one this code knows. */
export function readRetention(raw: unknown): Retention | null {
  if (raw === "keep") return "keep";
  if (
    typeof raw === "number" &&
    Number.isInteger(raw) &&
    raw >= RETENTION_MIN_DAYS &&
    raw <= RETENTION_MAX_DAYS
  ) {
    return raw;
  }
  return null;
}

/** The project's rules, every kind answered. */
export function readFileRetention(raw: unknown): FileRetention {
  const given = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const out = { ...DEFAULT_FILE_RETENTION };
  for (const kind of FILE_KINDS) {
    const rule = readRetention((given as Record<string, unknown>)[kind]);
    if (rule !== null) out[kind] = rule;
  }
  return out;
}

/**
 * The sentence the route answers a rule it cannot take with, or null when
 * every kind given is a rule. A kind nobody named is left alone.
 */
export function retentionRefused(raw: unknown): string | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return "File retention is a rule for each kind of file.";
  }
  for (const [kind, rule] of Object.entries(raw)) {
    if (!(FILE_KINDS as readonly string[]).includes(kind)) {
      return `There is no kind of file called ${kind}.`;
    }
    if (readRetention(rule) === null) {
      return `${FILE_KIND_WORDS[kind as FileKind]} are kept, or deleted ${RETENTION_MIN_DAYS} to ${RETENTION_MAX_DAYS} days after the task is archived.`;
    }
  }
  return null;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Whether a file's days are up. It counts from the task's `archivedAt`, so
 * putting the task back stops the clock and archiving it again starts it
 * from zero. A task that is not archived keeps every file.
 */
export function isDue(
  file: { mime: string },
  archivedAt: Date | string | null,
  rules: FileRetention,
  now: number = Date.now(),
): boolean {
  if (!archivedAt) return false;
  const rule = rules[fileKindOf(file.mime)];
  if (rule === "keep") return false;
  return now - new Date(archivedAt).getTime() > rule * DAY_MS;
}
