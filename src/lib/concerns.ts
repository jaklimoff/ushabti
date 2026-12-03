/**
 * Who one line of the feed concerns, and who follows its task after it.
 *
 * `concerns-write.ts` reads the facts of a line from the rows, inside the
 * change's own transaction, and asks this one function. Nothing here reads
 * the database, so a unit test drives every rule.
 *
 * A pointer is an index into the feed: the line, the person and one reason.
 * The words stay on the line.
 */

import { newlyNamed } from "./named";

/** Why a line concerns somebody, in the order a tie is settled. */
export const CONCERN_REASONS = ["ask", "mention", "assigned", "comment"] as const;
export type ConcernReason = (typeof CONCERN_REASONS)[number];

/** Why somebody follows a task. The first one stays. `followed` is by hand, from the task menu or the Inbox. */
export type FollowReason = "mentioned" | "set" | "commented" | "followed";

/** A member of the project now: a person or an agent. */
export type ConcernMember = { id: string; name: string; kind: string };

/** What a line says, as far as who it concerns. */
export type LineFacts = {
  actorId: string | null;
  /** Whom a run that starts to wait asks, as `askedOf` answers. */
  asked?: readonly string[];
  /** Words the line changed, before and after. A new text has "" before. */
  texts?: readonly { before: string; after: string }[];
  /** People a person value was set to. */
  assigned?: readonly string[];
  /** A comment was posted: every follower hears, and its author follows. */
  commentPosted?: boolean;
  /** People the line puts on the task and tells nothing: an import. */
  followOnly?: readonly string[];
};

export type Concern = {
  pointers: Map<string, ConcernReason>;
  follows: Map<string, FollowReason>;
};

/**
 * The pointers of one line and the follows it starts.
 *
 * Only a person who is a member now is concerned or follows; an agent keeps
 * the feed. The actor is never concerned by their own line, but their own
 * comment and a value they set to themselves still make them a follower.
 * `followers` are the task's followers before the line, as rows hold them.
 */
export function concernOf(
  facts: LineFacts,
  members: readonly ConcernMember[],
  followers: ReadonlySet<string>,
): Concern {
  const people = new Set(members.filter((m) => m.kind === "human").map((m) => m.id));
  const only = (ids: Iterable<string>) => [...ids].filter((id) => people.has(id));

  const named = new Set<string>();
  for (const t of facts.texts ?? []) {
    for (const id of newlyNamed(t.before, t.after, members)) named.add(id);
  }
  const mentioned = only(named);
  const assigned = only(facts.assigned ?? []);

  const follows = new Map<string, FollowReason>();
  const follow = (ids: Iterable<string>, reason: FollowReason) => {
    for (const id of only(ids)) if (!follows.has(id)) follows.set(id, reason);
  };
  follow(mentioned, "mentioned");
  follow(assigned, "set");
  if (facts.commentPosted && facts.actorId) follow([facts.actorId], "commented");
  follow(facts.followOnly ?? [], "set");

  const pointers = new Map<string, ConcernReason>();
  const point = (ids: Iterable<string>, reason: ConcernReason) => {
    for (const id of only(ids)) {
      if (id === facts.actorId || pointers.has(id)) continue;
      pointers.set(id, reason);
    }
  };
  point(facts.asked ?? [], "ask");
  point(mentioned, "mention");
  point(assigned, "assigned");
  if (facts.commentPosted) point([...followers, ...follows.keys()], "comment");

  return { pointers, follows };
}
