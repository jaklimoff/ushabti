/**
 * What a person's Inbox shows: the kinds of line, one project, and who acted.
 *
 * It is one value on the person, `users.inbox_choice`, read afresh by
 * `readInboxChoice()` on every read and every write, as a filter is read: a
 * kind the code no longer knows and a project the person is no longer in are
 * dropped, and a choice that drops to nothing shows everything. Nothing here
 * reads the database, so a unit test drives every rule.
 */

import type { ConcernReason } from "./concerns";

/** The kinds a chip narrows to, in the order the chips are drawn. */
export const INBOX_KINDS = ["mention", "assigned", "comment", "ask"] as const;
export type InboxKind = (typeof INBOX_KINDS)[number] & ConcernReason;

export const INBOX_KIND_WORDS: Record<InboxKind, string> = {
  mention: "Mentions",
  assigned: "Assigned to me",
  comment: "Comments",
  ask: "Agent asks",
};

/** Who acted on a line: everybody, a person or an agent. */
export type InboxWho = "all" | "human" | "agent";

export const INBOX_WHO: { id: InboxWho; label: string }[] = [
  { id: "all", label: "Everyone" },
  { id: "human", label: "People" },
  { id: "agent", label: "Agents" },
];

export type InboxChoice = {
  /** The kinds that show. None shows every kind. */
  kinds: InboxKind[];
  /** The one project that shows, or null for all of them. */
  project: string | null;
  who: InboxWho;
};

/** A project the person is in, for the picker, in their Home order. */
export type InboxProject = { id: string; name: string; color: string };

export const EVERYTHING: InboxChoice = { kinds: [], project: null, who: "all" };

const isKind = (k: unknown): k is InboxKind =>
  typeof k === "string" && (INBOX_KINDS as readonly string[]).includes(k);

/**
 * The choice as it stands now: stored words read against the kinds the code
 * knows and the projects the person is in. The kinds come back in chip order,
 * each once.
 */
export function readInboxChoice(stored: unknown, memberOf: ReadonlySet<string>): InboxChoice {
  if (!stored || typeof stored !== "object" || Array.isArray(stored)) return EVERYTHING;
  const raw = stored as Record<string, unknown>;
  const picked = new Set(Array.isArray(raw.kinds) ? raw.kinds.filter(isKind) : []);
  const kinds = INBOX_KINDS.filter((k) => picked.has(k));
  const project = typeof raw.project === "string" && memberOf.has(raw.project) ? raw.project : null;
  const who: InboxWho = raw.who === "human" || raw.who === "agent" ? raw.who : "all";
  return { kinds, project, who };
}

/** Whether the choice hides anything. */
export function narrows(choice: InboxChoice): boolean {
  return choice.kinds.length > 0 || choice.project !== null || choice.who !== "all";
}

/** The choice with one kind pressed or let go. */
export function toggleKind(choice: InboxChoice, kind: InboxKind): InboxChoice {
  const on = new Set(choice.kinds);
  if (on.has(kind)) on.delete(kind);
  else on.add(kind);
  return { ...choice, kinds: INBOX_KINDS.filter((k) => on.has(k)) };
}

export function sameChoice(a: InboxChoice, b: InboxChoice): boolean {
  return (
    a.project === b.project &&
    a.who === b.who &&
    a.kinds.length === b.kinds.length &&
    a.kinds.every((k, i) => b.kinds[i] === k)
  );
}

/** "A", "A and B", "A, B and C". */
function listed(words: string[]): string {
  if (words.length <= 1) return words.join("");
  return `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

/**
 * How the choice narrows, in words beside the title: "Mentions and Assigned
 * to me only, in Docs". Null while it shows everything.
 */
export function choiceSaid(choice: InboxChoice, projectName: string | null): string | null {
  const parts: string[] = [];
  if (choice.kinds.length) parts.push(listed(choice.kinds.map((k) => INBOX_KIND_WORDS[k])));
  if (choice.who === "human") parts.push("by people");
  if (choice.who === "agent") parts.push("by agents");
  if (choice.project !== null) parts.push(`in ${projectName ?? "one project"}`);
  if (!parts.length) return null;
  parts[0] = `${parts[0]} only`;
  const said = parts.join(", ");
  return said.charAt(0).toUpperCase() + said.slice(1);
}
