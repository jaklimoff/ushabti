import { droppedSaid } from "@/lib/when";
import { sourceName } from "@/lib/import/source";

/* A person line stores the id, so a person who was renamed reads by the
   name they have now. A line older than the type field is tried as an id
   too: a member id is never somebody's words. */
function valueSaid(
  d: { type?: string; value?: string; personId?: string | null },
  nameOf: (id: unknown) => string | null,
): string {
  if (d.type === undefined || d.type === "person") {
    const named = nameOf(d.personId ?? d.value);
    if (named) return named;
  }
  return d.value ?? "empty";
}

/** A piece of a line. What a value became reads brighter than what it was. */
export type Said = { text: string; tone?: "was" | "now" };

/* A line that says what came and what went, for a value that is a list. */
function listSaid(who: string, property: string, added: string[], removed: string[]): Said[] {
  const plus = added.join(", ");
  const minus = removed.join(", ");
  if (added.length && removed.length) {
    return [
      { text: `${who} added ` },
      { text: plus, tone: "now" },
      { text: ` to ${property} and took ` },
      { text: minus, tone: "was" },
      { text: " away" },
    ];
  }
  if (added.length) {
    return [{ text: `${who} added ` }, { text: plus, tone: "now" }, { text: ` to ${property}` }];
  }
  return [
    { text: `${who} took ` },
    { text: minus, tone: "was" },
    { text: ` away from ${property}` },
  ];
}

/* A deleted comment is named by whose it was, never by its words. */
function whoseComment(
  d: { authorId?: string | null; byProject?: boolean },
  entry: { actor: { id?: string } | null },
  projectName: string,
  nameOf: (id: unknown) => string | null,
): string {
  if (d.byProject) return `${projectName}'s comment`;
  if (d.authorId && d.authorId === entry.actor?.id) return "their own comment";
  const named = nameOf(d.authorId);
  return named ? `${named}'s comment` : "a comment";
}

export function describeActivity(
  entry: {
    kind: string;
    data: Record<string, unknown>;
    actor: { id?: string; name: string } | null;
  },
  projectName: string,
  nameOf: (id: unknown) => string | null,
): string {
  return activityWords(entry, projectName, nameOf)
    .map((s) => s.text)
    .join("");
}

/** The words of a line, in pieces, so the panel can draw the new value
    brighter than the old one. A line with no `from` was written before it
    kept one, or by a write that changed nothing, and reads as it always did. */
export function activityWords(
  entry: {
    kind: string;
    data: Record<string, unknown>;
    actor: { id?: string; name: string } | null;
  },
  projectName: string,
  nameOf: (id: unknown) => string | null,
): Said[] {
  const said = describeLine(entry, projectName, nameOf);
  return typeof said === "string" ? [{ text: said }] : said;
}

function describeLine(
  entry: {
    kind: string;
    data: Record<string, unknown>;
    actor: { id?: string; name: string } | null;
  },
  projectName: string,
  nameOf: (id: unknown) => string | null,
): string | Said[] {
  // A roll, which older releases did on a sprint's end, had no person behind it.
  const who = entry.actor?.name ?? (entry.data.rolled ? projectName : "Someone");
  const d = entry.data as {
    property?: string;
    type?: string;
    value?: string;
    personId?: string | null;
    fromPersonId?: string | null;
    added?: string[];
    removed?: string[];
    title?: string;
    text?: string;
    from?: string;
    action?: string;
    by?: string;
    forName?: string;
    to?: string;
    blockerKey?: string;
    parentKey?: string;
    source?: string;
    name?: string;
    dropped?: string[];
    hidBy?: string | null;
    authorId?: string | null;
    byProject?: boolean;
    restoredFrom?: string;
    restoredActorId?: string | null;
  };
  switch (entry.kind) {
    case "created":
      return `${who} created the task`;
    case "title":
      if (typeof d.from === "string") {
        return [
          { text: `${who} renamed it from “` },
          { text: d.from, tone: "was" },
          { text: "” to “" },
          { text: d.title ?? "", tone: "now" },
          { text: "”" },
        ];
      }
      return `${who} renamed it to “${d.title ?? ""}”`;
    case "description":
      if (d.restoredFrom) {
        const own = !!d.restoredActorId && d.restoredActorId === entry.actor?.id;
        const named = own ? null : nameOf(d.restoredActorId);
        const lead = `${who} put the description back as it was before `;
        if (own) return `${lead}their own edit`;
        if (!named) return `${lead}an earlier edit`;
        return [{ text: lead }, { text: `${named}’s`, tone: "now" }, { text: " edit" }];
      }
      return `${who} edited the description`;
    case "value":
      /* A line about values a change hid names what went, and the change
         that hid them has its own line beside it. */
      if (d.dropped?.length) return droppedSaid(d.hidBy ?? null, d.dropped);
      if (typeof d.from === "string") {
        const property = d.property ?? "a property";
        if (
          Array.isArray(d.added) &&
          Array.isArray(d.removed) &&
          (d.added.length || d.removed.length)
        ) {
          return listSaid(who, property, d.added, d.removed);
        }
        const was = valueSaid({ type: d.type, value: d.from, personId: d.fromPersonId }, nameOf);
        return [
          { text: `${who} set ${property} from ` },
          { text: was, tone: "was" },
          { text: " to " },
          { text: valueSaid(d, nameOf), tone: "now" },
        ];
      }
      return `${who} set ${d.property ?? "a property"} to ${valueSaid(d, nameOf)}`;
    case "checklist":
      if (d.action === "removed") return `${who} removed the checklist item “${d.text ?? ""}”`;
      if (d.action === "renamed") return `${who} reworded “${d.from ?? ""}” to “${d.text ?? ""}”`;
      return `${who} ${d.action ?? "changed"} “${d.text ?? ""}”`;
    case "comment":
      if (d.action === "edited") return `${who} edited a comment`;
      if (d.action === "deleted")
        return `${who} deleted ${whoseComment(d, entry, projectName, nameOf)}`;
      return `${who} left a comment`;
    case "attachment":
      // The hourly sweep has nobody behind it, and says why the file went.
      if (d.action === "removed" && entry.data.swept) {
        const days = typeof entry.data.days === "number" ? entry.data.days : null;
        return days === null
          ? `The file “${d.name ?? ""}” was removed after the archive`
          : `The file “${d.name ?? ""}” was removed ${days} ${days === 1 ? "day" : "days"} after the archive`;
      }
      return d.action === "removed"
        ? `${who} removed the file “${d.name ?? ""}”`
        : `${who} attached “${d.name ?? ""}”`;
    case "archive":
      return d.action === "restored" ? `${who} put the task back` : `${who} archived the task`;
    case "import":
      /* One import writes a line on the project with the counts and one on
         every task it made. Only a task's lines reach this panel. */
      return `${who} brought this in from ${sourceName(d.source) ?? "another board"}`;
    case "link":
      if (d.action === "parented") return `${who} made it part of ${d.parentKey || "another task"}`;
      if (d.action === "unparented") {
        return `${who} took it out of ${d.parentKey || "another task"}`;
      }
      return d.action === "unlinked"
        ? `${who} stopped it waiting on ${d.blockerKey || "another task"}`
        : `${who} made it wait on ${d.blockerKey || "another task"}`;
    case "run": {
      // A hand-over is the one run line that names somebody else.
      if (d.action === "handed_over") return `${who} handed the task to ${d.to || "somebody else"}`;
      // `lost` is the one word two things write, so the line asks for the
      // author first and falls back to the word alone for a line written
      // before the author was on it.
      const word = RUN_WORDS[`${d.action}:${d.by}`] ?? RUN_WORDS[d.action ?? ""];
      return `${who} ${word ?? "changed the run"}`;
    }
    // A line on the project, not on a task. No screen draws one yet.
    case "reset":
      return `${who} made a reset link for ${d.forName ?? "somebody"}`;
    default:
      return `${who} made a change`;
  }
}

const RUN_WORDS: Record<string, string> = {
  started: "started a run",
  waiting: "asked a question",
  done: "finished the run",
  failed: "stopped with a failure",
  stopped: "stopped the run",
  taken_over: "took the task over",
  /* `lost` says two things: the board closed a run nobody answered for, or an
     agent said goodbye as its session ended. `lostBy` decides which when the
     line is written, and the two read nothing alike. */
  lost: "stopped answering, so the board closed the run",
  "lost:lease": "stopped answering, so the board closed the run",
  "lost:agent": "shut down, and the run ended with it",
};
