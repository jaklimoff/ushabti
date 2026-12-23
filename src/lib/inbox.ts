/**
 * The Inbox: the lines of the feed that concern one person, read through the
 * pointers `concerns-write.ts` wrote, folded into one row per task.
 *
 * Nothing here reads the database or the clock, so a unit test drives every
 * rule. `inbox-read.ts` reads the rows and hands them here.
 *
 * Read state is one moment per person, the cursor, and never a mark on a
 * row: a row is new when its newest line came after the cursor.
 */

import { shortDay } from "./board";
import { formatterFor } from "./day";
import type { ConcernReason } from "./concerns";
import type { InboxChoice, InboxProject } from "./inbox-choice";
import { namedIn } from "./named";

/** How many rows one read holds. Show earlier brings as many again. */
export const INBOX_PAGE = 50;

/** How long an excerpt may be before the server cuts it. The row cuts it again to its width. */
const EXCERPT_CHARS = 160;

/** Who acted on a line, as a row draws them. */
export type InboxActor = {
  id: string;
  name: string;
  color: string;
  emoji: string | null;
  kind: "human" | "agent";
  /** No longer a member of the project: still named, drawn as gone. */
  gone: boolean;
};

/** One line about one task, as `inbox-read.ts` reads it. */
export type InboxLine = {
  id: string;
  at: string;
  kind: string;
  reason: ConcernReason;
  data: Record<string, unknown>;
  actor: InboxActor | null;
  /** The words the line is about: a comment, a description after its change, or a question. */
  text: string | null;
  /** The name a person property has now, for a line that set one. */
  property: string | null;
};

/** One task the person's lines are about, before it is folded. */
export type InboxTask = {
  taskId: string;
  key: string;
  title: string;
  description: string;
  archived: boolean;
  project: { id: string; name: string; color: string; timeZone: string };
  /** The newest line's moment: the row's place, and whether it is new. */
  last: string;
  /** How many lines about this task concern the person. */
  lines: number;
  /** The newest line. */
  newest: InboxLine;
  /** The newest ask, when there is one. */
  ask: InboxLine | null;
  /** The open run of the task, when it waits: since when. */
  waitingSince: string | null;
  /** The person properties the reader holds on the task now, by name, in Settings order. */
  holds: string[];
  /** Why the reader follows the task, as `task_followers` keeps it. */
  follows: string | null;
};

/** One row of the Inbox. */
export type InboxRow = {
  taskId: string;
  key: string;
  title: string;
  archived: boolean;
  projectId: string;
  projectName: string;
  projectColor: string;
  timeZone: string;
  /** The newest line's moment. A row is new when this is after the cursor. */
  at: string;
  /** The moment of the line the row shows. */
  lineAt: string;
  /** The other lines folded into this row. */
  more: number;
  actor: InboxActor | null;
  said: string;
  excerpt: string | null;
  /** While the ask the row shows still waits: since when. */
  waitingSince: string | null;
  /** Why the reader hears of a comment, quietly. */
  why: string | null;
  /** The row shows a comment on a followed task: it offers Unfollow. */
  comment: boolean;
  /** Whether the reader follows the task now. */
  following: boolean;
};

/** What the sidebar knows of the Inbox: how many rows are new, and whether it holds any. */
export type InboxCount = { count: number; any: boolean };

export const NO_INBOX: InboxCount = { count: 0, any: false };

/** What one read answers. */
export type InboxPage = {
  rows: InboxRow[];
  /** The cursor as the read found it. Null for somebody who never looked. */
  seenAt: string | null;
  /** Whether there are rows older than the last one. */
  earlier: boolean;
  /** What the person chose to show, read afresh. */
  choice: InboxChoice;
  /** The projects the person is in, in their Home order, for the picker. */
  projects: InboxProject[];
};

/**
 * One row of a task's lines. While an ask on the task still waits, it is the
 * line the row shows, whatever came after it.
 */
export function rowOf(task: InboxTask, reader: { id: string; name: string }): InboxRow {
  const waiting = task.ask !== null && task.waitingSince !== null && isCurrentAsk(task);
  const line = waiting ? task.ask! : task.newest;
  const { said, excerpt } = sentenceOf(line, { waiting, reader, title: task.title, task });
  return {
    taskId: task.taskId,
    key: task.key,
    title: task.title,
    archived: task.archived,
    projectId: task.project.id,
    projectName: task.project.name,
    projectColor: task.project.color,
    timeZone: task.project.timeZone,
    at: task.last,
    lineAt: line.at,
    more: Math.max(0, task.lines - 1),
    actor: line.actor,
    said,
    excerpt,
    waitingSince: waiting ? task.waitingSince : null,
    why: line.reason === "comment" ? whyOf(task) : null,
    comment: line.reason === "comment",
    following: task.follows !== null,
  };
}

/* The run that waits now asked its question at or after the newest ask line;
   an older ask line belongs to a question that was answered. */
function isCurrentAsk(task: InboxTask): boolean {
  if (!task.ask || !task.waitingSince) return false;
  /* The line and the run's moment are written by one report, a few
     milliseconds apart; a second later is another question. */
  return Math.abs(new Date(task.waitingSince).getTime() - new Date(task.ask.at).getTime()) < 1000;
}

/** Why a comment reaches the reader: a person value they hold now, else why they follow. */
export function whyOf(task: Pick<InboxTask, "holds" | "follows">): string | null {
  if (task.holds.length) return `You are ${task.holds[0]}`;
  if (task.follows === "mentioned") return "You were mentioned";
  if (task.follows === "commented") return "You commented";
  if (task.follows === "followed") return "You follow this";
  return null;
}

/** The sentence a line says, and its excerpt. */
export function sentenceOf(
  line: InboxLine,
  ctx: {
    waiting: boolean;
    reader: { id: string; name: string };
    title: string;
    task: Pick<InboxTask, "description" | "holds">;
  },
): { said: string; excerpt: string | null } {
  switch (line.reason) {
    case "ask":
      return {
        said: ctx.waiting ? "asks you" : "asked you",
        excerpt: excerptOf(line.text ?? ""),
      };
    case "comment":
      return { said: "commented", excerpt: excerptOf(line.text ?? "") };
    case "assigned": {
      const name = line.property ?? ctx.task.holds[0] ?? null;
      return { said: name ? `set ${name} to you` : "set you on it", excerpt: null };
    }
    case "mention": {
      const me = [{ id: ctx.reader.id, name: ctx.reader.name }];
      if (line.kind === "title") return { said: "mentioned you in the title", excerpt: null };
      if (line.kind === "description") {
        return {
          said: "mentioned you in the description",
          excerpt: excerptOf(line.text ?? "", ctx.reader.name),
        };
      }
      if (line.kind === "created") {
        if (namedIn(ctx.title, me).size) {
          return { said: "mentioned you in the title", excerpt: null };
        }
        return {
          said: "mentioned you in the description",
          excerpt: excerptOf(ctx.task.description, ctx.reader.name),
        };
      }
      return { said: "mentioned you", excerpt: excerptOf(line.text ?? "", ctx.reader.name) };
    }
    default:
      return { said: "", excerpt: null };
  }
}

/**
 * Markdown as plain words on one line, from the line that names `name` when
 * there is one, cut with an ellipsis. Null for no words.
 */
export function excerptOf(markdown: string, name?: string): string | null {
  let text = markdown.replace(/\r/g, "");
  /* A fenced block is code, not a sentence. One left open runs to the end
     of the text, never to the end of its first line. */
  text = text.replace(/^(```|~~~)[^\n]*(?:\n[\s\S]*?)??(?:\n\1[^\n]*|(?![\s\S]))/gm, " ");
  if (name) {
    const lines = text.split("\n");
    const at = lines.findIndex((l) => namedIn(l, [{ id: "_", name }]).size > 0);
    if (at > 0) text = lines.slice(at).join("\n");
  }
  const said = plainOf(text);
  if (!said) return null;
  return said.length > EXCERPT_CHARS ? `${said.slice(0, EXCERPT_CHARS - 1).trimEnd()}…` : said;
}

/** Markdown with its marks taken off, on one line. */
export function plainOf(markdown: string): string {
  const lines = markdown
    /* Images and links keep their words. No part of a mark may hold its
         own opener, so an opener that never closes is given up at the next
         one instead of at the end of the text. A URL may hold one level
         of parens, as a Wikipedia link does. */
    .replace(/!\[([^[\]]*)\]\([^()]*(?:\([^()]*\)[^()]*)*\)/g, "$1")
    .replace(/\[([^[\]]+)\]\([^()]*(?:\([^()]*\)[^()]*)*\)/g, "$1")
    .replace(/<\/?[a-zA-Z][^<>]*>/g, "")
    /* What opens a line: a heading, a quote, a list item, a task box, a rule. */
    .replace(/^[ \t]*(#{1,6}[ \t]+|>[ \t]?)+/gm, "")
    .replace(/^[ \t]*([-*+]|\d+[.)])[ \t]+(\[[ xX]\][ \t]+)?/gm, "")
    .replace(/^[ \t]*([-*_][ \t]*){3,}$/gm, "");
  /* Emphasis, strike and code around words. */
  return unbold(lines)
    .replace(/(^|[^\w*])\*(?=\S)([^*\n]*?\S)\*(?!\w)/g, "$1$2")
    .replace(/(^|[^\w])_(?=\S)([^_\n]*?\S)_(?!\w)/g, "$1$2")
    .replace(/~~?(?=\S)([^~\n]*?\S)~~?/g, "$1")
    .replace(/`+([^`\n]*)`+/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

const SPACE = /\s/;

/**
 * `**words**` and `__words__` with the marks taken off, as
 * `/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g` would, in one pass. That pattern looked
 * for a closer from every opener, so a comment of unclosed `**` took
 * quadratic time on the server that draws the Inbox. A mark with no closer
 * after one opener has none after any later one, so it is not looked for
 * again.
 */
export function unbold(text: string): string {
  const dead = { "**": false, __: false };
  let out = "";
  let from = 0;
  let i = 0;
  while (i < text.length - 1) {
    const pair = text.slice(i, i + 2);
    const mark = pair === "**" || pair === "__" ? pair : null;
    if (!mark || dead[mark] || i + 2 >= text.length || SPACE.test(text[i + 2])) {
      i++;
      continue;
    }
    let j = text.indexOf(mark, i + 3);
    while (j !== -1 && SPACE.test(text[j - 1])) j = text.indexOf(mark, j + 1);
    if (j === -1) {
      dead[mark] = true;
      continue;
    }
    out += text.slice(from, i) + text.slice(i + 2, j);
    from = j + 2;
    i = from;
  }
  return out + text.slice(from);
}

/** How long ago, short: "now", "5m", "3h", then "Yesterday", "Mon", and the day in the project's zone. */
export function shortAgo(iso: string, now: number, timeZone: string): string {
  const diff = Math.max(0, now - new Date(iso).getTime());
  const day = 24 * 60 * 60_000;
  if (diff < day) return waitedFor(iso, now);
  /* Days are read in the project's zone, by name, so the server and the
     browser write the same words. */
  const dayOf = (t: number | string) =>
    formatterFor("en-GB", timeZone, { year: "numeric", month: "2-digit", day: "2-digit" }).format(
      new Date(t),
    );
  if (dayOf(iso) === dayOf(now - day)) return "Yesterday";
  if (diff < 6 * day) {
    return formatterFor("en-GB", timeZone, { weekday: "short" }).format(new Date(iso));
  }
  return shortDay(iso, timeZone, now);
}

/** How long something has waited: "now", "5m", "3h", "2d". */
export function waitedFor(iso: string, now: number): string {
  const diff = Math.max(0, now - new Date(iso).getTime());
  const minute = 60_000;
  const hour = 60 * minute;
  if (diff < minute) return "now";
  if (diff < hour) return `${Math.floor(diff / minute)}m`;
  if (diff < 24 * hour) return `${Math.floor(diff / hour)}h`;
  return `${Math.floor(diff / (24 * hour))}d`;
}

/** Whether a row is new: its newest line came after the cursor. Everything is new to somebody who never looked. */
export function isNew(row: Pick<InboxRow, "at">, seenAt: string | null): boolean {
  return seenAt === null || new Date(row.at).getTime() > new Date(seenAt).getTime();
}

/** How many rows are new. */
export function newCount(rows: readonly Pick<InboxRow, "at">[], seenAt: string | null): number {
  return rows.filter((r) => isNew(r, seenAt)).length;
}

/**
 * Where the cursor moves when the page drew these rows: to the newest line
 * drawn, never to now, so a line that arrives between the read and the write
 * stays new. Null when that moves nothing.
 */
export function cursorAfter(rows: readonly Pick<InboxRow, "at">[], seenAt: string | null) {
  let newest: string | null = null;
  for (const r of rows) if (!newest || r.at > newest) newest = r.at;
  if (!newest) return null;
  if (seenAt && new Date(newest).getTime() <= new Date(seenAt).getTime()) return null;
  return newest;
}

/**
 * Rows read again joined to the rows the page holds: a task read again takes
 * its new row, and the earlier rows the page brought stay below. Newest first.
 */
export function joinRows(fresh: readonly InboxRow[], held: readonly InboxRow[]): InboxRow[] {
  const seen = new Set(fresh.map((r) => r.taskId));
  const rows = [...fresh, ...held.filter((r) => !seen.has(r.taskId))];
  return rows.sort((a, b) =>
    a.at === b.at ? (a.taskId < b.taskId ? 1 : -1) : a.at < b.at ? 1 : -1,
  );
}
