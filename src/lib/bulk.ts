import { isId, lowerId } from "./ids";
import type { PropertyType, TaskValue } from "./types";
import { errorText } from "./error-text";

/**
 * The rules one bulk write obeys, apart from the database.
 *
 * Setting one property on many tasks is one call and not many: N calls coerce
 * the value N times, ring N doorbells, and can leave the board half set with
 * nothing on screen saying which half. So the route takes a list of ids, and
 * every rule that can refuse it lives here, where a test can ask it without a
 * server. Archiving the tasks somebody picked names its ids the same way, and
 * reads them with the same rules.
 */

/**
 * How many tasks one call may name.
 *
 * It is a ceiling and not a target. A board of this size is already more than
 * anybody picks by hand, and the statement that writes it holds every row in
 * memory, so the limit is what keeps one request from becoming a long one.
 */
export const BULK_LIMIT = 200;

export type IdsRead = { ok: true; ids: string[] } | { ok: false; said: string };

/**
 * What the caller named, or the sentence to refuse it with.
 *
 * The same id twice is one task, so the list is made unique before it is
 * counted: a caller that sends a duplicate meant one write, and two rows in
 * one statement about one task is what an upsert refuses outright.
 */
export function readTaskIds(raw: unknown): IdsRead {
  if (!Array.isArray(raw)) return { ok: false, said: "Name the tasks as a list of ids." };
  /* An empty string, and anything else that is not an id, is a bad entry like
     any other: refused rather than dropped. A caller that sent one meant a
     task, and a call that quietly set two of the three it named would be the
     half-set board in miniature. The shape is the same one every path id is
     read by, so a bad id in a body cannot reach the database either. */
  if (raw.some((id) => !isId(id))) {
    return { ok: false, said: "Name the tasks as a list of ids." };
  }
  /* Lower case, so an id sent in upper case is the one task and matches the
     rows the database answers with. */
  const ids = Array.from(new Set((raw as string[]).map(lowerId)));
  if (ids.length === 0) return { ok: false, said: "Name at least one task." };
  if (ids.length > BULK_LIMIT) {
    /* Neither "set" nor "archive": two routes print this one sentence, and a
       refusal that named the wrong verb would be about a call nobody made. */
    return { ok: false, said: `That is more than ${BULK_LIMIT} tasks at once. Name fewer.` };
  }
  return { ok: true, ids };
}

/** One task as the database answers for it: on this board, and live or not. */
export type BulkRow = { id: string; archivedAt: Date | string | null };

/**
 * Every named id has to be a task this board has.
 *
 * A task of another project is simply not among the rows the project's own
 * query found, and a deleted one is not either, because every read hides it.
 * One sentence answers all of them: what a token may not see, it may not name.
 */
export function onBoardSaid(ids: string[], rows: { id: string }[]): string | null {
  const found = new Set(rows.map((row) => row.id));
  for (const id of ids) {
    if (!found.has(id)) return "One of those tasks is not on this board.";
  }
  return null;
}

/**
 * What the rows found say about the ids asked for, or null when nothing is
 * wrong.
 *
 * A whole call is refused rather than part of it. Writing the tasks it can
 * reach and dropping the rest would leave the board half set, and the answer
 * would have to say which half — which is the very thing one route exists to
 * avoid.
 *
 * An archived task is refused with the rest. No view draws one, so it cannot
 * be picked on a board; an id that names one came from somewhere else, and
 * setting a property on a card nobody can see is a change with nothing to show
 * for it. The way to change an archived task is to put it back first, which is
 * one press on the archive page.
 */
export function rowsSaid(ids: string[], rows: BulkRow[]): string | null {
  const said = onBoardSaid(ids, rows);
  if (said) return said;
  const archived = new Set(rows.filter((row) => row.archivedAt).map((row) => row.id));
  for (const id of ids) {
    if (archived.has(id)) return "One of those tasks is archived. Put it back first.";
  }
  return null;
}

/** The two things one archive call can name. */
export type ArchiveAsk =
  { kind: "tasks"; ids: string[] } | { kind: "column"; propertyId: string; value: unknown };

export type ArchiveRead = { ok: true; ask: ArchiveAsk } | { ok: false; said: string };

/**
 * Which of the two an archive call is asking for, or the sentence to refuse
 * it with.
 *
 * They are one route because they are one act: cards leave the board and keep
 * their history, and one route is one place that says who may do it. `taskIds`
 * decides — a body that carries it names tasks, whatever else is on it —
 * because a caller that named the tasks knows which tasks it meant, and a
 * property beside them could only disagree.
 */
export function readArchiveAsk(input: {
  taskIds?: unknown;
  propertyId?: unknown;
  value?: unknown;
}): ArchiveRead {
  if (input.taskIds !== undefined) {
    const read = readTaskIds(input.taskIds);
    if (!read.ok) return read;
    return { ok: true, ask: { kind: "tasks", ids: read.ids } };
  }
  if (typeof input.propertyId !== "string") {
    return { ok: false, said: "Name the tasks, or the property the columns come from." };
  }
  return {
    ok: true,
    ask: { kind: "column", propertyId: input.propertyId, value: input.value ?? null },
  };
}

/**
 * Whether **Set…** offers a property for the picked tasks. A Link holds a list
 * that each task has of its own, and one pasted link would replace every list
 * picked. A multi-select is offered, because its options are the board's; it
 * is set one option at a time, through `Change`, so the others stay. Tasks is
 * offered and replaces: the list is built in the bar with the field's own
 * picker, so what lands on every card is the list on the screen.
 */
export function canSetOnMany(type: PropertyType): boolean {
  return type !== "link";
}

/**
 * Whether **Set…** offers to clear a property on the picked tasks. These are
 * the types whose control cannot say "nothing" on its own: a text, a number
 * and a date box that is left empty sends nothing, and a list picker only
 * adds. A Link is offered here though it cannot be set, because nothing is
 * the one list every task may share. A select, a person and a checkbox
 * already pick nothing in their own pickers.
 */
export function canClearOnMany(type: PropertyType): boolean {
  return (
    type === "text" ||
    type === "number" ||
    type === "date" ||
    type === "link" ||
    type === "relation"
  );
}

/**
 * What a bulk set does to a multi-select: put one option on, or take it off.
 *
 * Each picked task carries labels of its own, so one list sent to all of them
 * would replace every one of those lists. Setting Bug on thirty tasks that way
 * took every other label off all thirty, and nothing said so. A change names
 * one option and leaves the rest of each task's list alone. A call without a
 * change still replaces, because an agent that sends a whole list means it.
 */
export type Change = "add" | "remove";

export type ChangeRead = { ok: true; change: Change | null } | { ok: false; said: string };

/** The change a call asked for, null for a plain set, or the sentence to refuse it. */
export function readChange(raw: unknown, type: PropertyType): ChangeRead {
  if (raw === undefined || raw === null) return { ok: true, change: null };
  if (raw !== "add" && raw !== "remove") {
    return { ok: false, said: 'A change is "add" or "remove".' };
  }
  if (type !== "multi_select") {
    return { ok: false, said: "Only a multi-select adds or takes off one option." };
  }
  return { ok: true, change: raw };
}

/**
 * One task's list after the change. The order it had is kept and a new option
 * goes on the end, so a card does not shuffle its chips. The server writes
 * this and the board draws it before the answer comes, so both ask here.
 */
export function changed(current: TaskValue, change: Change, optionId: string): string[] {
  const list = Array.isArray(current) ? current : [];
  if (change === "remove") return list.filter((id) => id !== optionId);
  return list.includes(optionId) ? list : [...list, optionId];
}

/** What a run of batches did: how many went, which ids did not, and why. */
export type BatchesRun = { count: number; left: string[]; said: string | null };

/**
 * Sends any number of ids as calls of at most `BULK_LIMIT`, one after another.
 *
 * The route keeps its ceiling, so a person who picked five hundred cards is
 * served by the browser asking three times. It stops at the first refusal:
 * the batches after it would most likely be refused for the same reason, and
 * the ids that were not sent are the ones to keep picked. `send` answers how
 * many it changed, because an archive counts only what was still live.
 */
export async function inBatches(
  ids: string[],
  send: (batch: string[]) => Promise<number>,
  size = BULK_LIMIT,
): Promise<BatchesRun> {
  let count = 0;
  for (let at = 0; at < ids.length; at += size) {
    try {
      count += await send(ids.slice(at, at + size));
    } catch (err) {
      const said = errorText(err, "The change did not save.");
      return { count, left: ids.slice(at), said };
    }
  }
  return { count, left: [], said: null };
}

/**
 * The toast for a run that stopped partway. Nothing went is the plain refusal,
 * exactly as one call says it; otherwise both counts, so a person knows the
 * board is half done and which half the picks still hold.
 */
export function batchesSaid(verb: "Archived" | "Set", total: number, run: BatchesRun): string {
  const said = run.said ?? "";
  if (total - run.left.length === 0) return said;
  return `${verb} ${total - run.left.length} of ${total}. The rest did not: ${said}`;
}
