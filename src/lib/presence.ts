import { shareEqual } from "./share";
import type { MemberDTO } from "./types";

/*
 * An agent is listening while it holds the project stream open. That is the
 * only thing that makes it hear a new task, so it is the only thing the word
 * may mean. A token that made a call yesterday is not listening; a watcher
 * with its socket open is.
 *
 * The server cannot see the other machine, so this is a lease, exactly like a
 * run's. The stream writes the moment while it lives, and the board compares
 * that moment with the clock. A process that died without closing its socket
 * falls off by itself, and nothing has to clean it up.
 */

/** How often an open stream says it is still open. The stream's own ping. */
export const LISTEN_TOUCH_MS = 25_000;

/** Two missed touches and a margin. Under this, the stream is there. */
export const LISTEN_LEASE_MS = 60_000;

export function isListening(listeningAt: string | null | undefined, now: number = Date.now()) {
  if (!listeningAt) return false;
  return now - new Date(listeningAt).getTime() < LISTEN_LEASE_MS;
}

/** The agents that would hear a task created now, in the members' order. */
export function listeningAgents(members: MemberDTO[], now: number = Date.now()): MemberDTO[] {
  return members.filter((m) => m.kind === "agent" && isListening(m.listeningAt, now));
}

/*
 * A person is on a task while one of their tabs has its panel open. Nothing
 * stores that: a tab says where it is, the server relays it on the stream, and
 * every other tab keeps its own room. It is the same lease as the agent's,
 * held in the browser instead of a row. A tab says it again every
 * `LISTEN_TOUCH_MS`, and a tab that has not been heard for `LISTEN_LEASE_MS`
 * is gone, so a laptop that went to sleep with a task open lets go of it by
 * itself.
 */

/** What one tab says about itself. `field` is the box it is typing in, if any. */
export type PresenceSaid = {
  clientId: string;
  userId: string;
  taskId: string | null;
  field: string | null;
};

/** What a tab knows about another tab: what it said, and when. */
export type PresenceEntry = PresenceSaid & {
  /** The last time this tab was heard. The lease counts from here. */
  heardAt: number;
  /** When it came to this task. The faces stand in that order. */
  since: number;
};

/** Every other tab this tab has heard, by its client id. */
export type Room = Record<string, PresenceEntry>;

/**
 * Takes one message into the room. It answers whether the tab was new here,
 * because a tab that hears a stranger says where it is once more, and that
 * is how a tab that just opened learns the room in a second instead of 25.
 */
export function mergePresence(
  room: Room,
  said: PresenceSaid,
  now: number = Date.now(),
): { room: Room; stranger: boolean } {
  const before = room[said.clientId];
  const since = before && before.taskId === said.taskId ? before.since : now;
  return {
    room: { ...room, [said.clientId]: { ...said, heardAt: now, since } },
    stranger: !before,
  };
}

/** Drops every tab that has not been heard for the length of the lease. */
export function expirePresence(room: Room, now: number = Date.now()): Room {
  const kept = Object.entries(room).filter(([, e]) => now - e.heardAt < LISTEN_LEASE_MS);
  if (kept.length === Object.keys(room).length) return room;
  return Object.fromEntries(kept);
}

/**
 * The people on one task other than me, once each, in the order they came.
 * Two tabs of one person are one face, and my own tabs are never a face: I
 * know I am here.
 */
export function peopleOn(
  room: Room,
  taskId: string,
  meId: string,
  now: number = Date.now(),
): string[] {
  return whoIsOn(room, taskId, undefined, meId, now);
}

/*
 * A tab that is typing in a box says which one: `"title"`, `"description"`,
 * or `checklistField(item)` for one checklist item. The others draw a line of
 * words on that box and nothing more. It blocks nobody, because a sign that
 * outlived its tab would otherwise lock a field for the length of a lease;
 * the save guard catches the rare two saves.
 */

/** The field word of one checklist item. */
export function checklistField(itemId: string): string {
  return `checklist:${itemId}`;
}

/**
 * The people other than me who are typing in one field of one task, once
 * each, in the order they came to the task. My own other tabs are never on
 * it: I know where I type.
 */
export function editorsOf(
  room: Room,
  taskId: string,
  field: string,
  meId: string,
  now: number = Date.now(),
): string[] {
  return whoIsOn(room, taskId, field, meId, now);
}

/**
 * The sign on a field: "Anna is editing the title", "Anna and Ben are editing
 * the title". Null when nobody is, so the line takes no room.
 */
export function editingSaid(names: string[], what: string): string | null {
  if (names.length === 0) return null;
  const who =
    names.length === 1
      ? names[0]
      : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  return `${who} ${names.length === 1 ? "is" : "are"} editing ${what}`;
}

function whoIsOn(
  room: Room,
  taskId: string,
  field: string | undefined,
  meId: string,
  now: number,
): string[] {
  return whoSits(seatsOn(room, taskId, meId, now), field);
}

/** One other tab on one task, without the moment it was last heard. */
export type Seat = { clientId: string; userId: string; field: string | null; since: number };

/**
 * The other tabs on one task that are still within the lease, in client id
 * order. A tab says where it is every 25 seconds, and that moves only its
 * `heardAt`, so this leaves it out: two readings of a room where nobody on
 * the task moved are equal by `sameSeats`, and a panel holds still.
 */
export function seatsOn(
  room: Room,
  taskId: string,
  meId: string,
  now: number = Date.now(),
): Seat[] {
  const out: Seat[] = [];
  for (const e of Object.values(room)) {
    if (e.taskId !== taskId || e.userId === meId) continue;
    if (now - e.heardAt >= LISTEN_LEASE_MS) continue;
    out.push({ clientId: e.clientId, userId: e.userId, field: e.field, since: e.since });
  }
  return out.sort((a, b) => (a.clientId < b.clientId ? -1 : a.clientId > b.clientId ? 1 : 0));
}

export function sameSeats(a: readonly Seat[], b: readonly Seat[]): boolean {
  return (
    a.length === b.length &&
    a.every(
      (s, i) =>
        s.clientId === b[i].clientId &&
        s.userId === b[i].userId &&
        s.field === b[i].field &&
        s.since === b[i].since,
    )
  );
}

/** The people in the seats, once each, in the order they came; in one field when named. */
export function whoSits(seats: readonly Seat[], field?: string): string[] {
  const first = new Map<string, number>();
  for (const s of seats) {
    if (field !== undefined && s.field !== field) continue;
    const at = first.get(s.userId);
    if (at === undefined || s.since < at) first.set(s.userId, s.since);
  }
  return [...first.entries()].sort((a, b) => a[1] - b[1]).map(([id]) => id);
}

/**
 * A tab's client id, or null. The server only relays it, but it lands in
 * every other tab's room, so it is held to the shape a tab makes: a UUID, or
 * the short random word an old browser falls back to.
 */
export function readClientId(value: unknown): string | null {
  return typeof value === "string" && /^[A-Za-z0-9-]{1,64}$/.test(value) ? value : null;
}

/**
 * The members with the lease taken off, as `before` wherever nothing else of
 * them changed. The stream moves an agent's lease every ping, so a board read
 * brings a new member for nothing a card draws. The cards, the rows and the
 * panel read this; the listening sign and the mention list read the lease.
 */
export function withoutLease(before: MemberDTO[] | null, fresh: readonly MemberDTO[]): MemberDTO[] {
  const out = fresh.map((m) => (m.listeningAt === null ? m : { ...m, listeningAt: null }));
  return before ? shareEqual(before, out) : out;
}
