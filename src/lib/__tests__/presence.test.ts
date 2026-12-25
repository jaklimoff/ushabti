import { describe, expect, it } from "vitest";
import {
  expirePresence,
  isListening,
  LISTEN_LEASE_MS,
  listeningAgents,
  mergePresence,
  sameSeats,
  seatsOn,
  whoSits,
  checklistField,
  editingSaid,
  type PresenceSaid,
  type Room,
} from "../presence";
import type { MemberDTO } from "../types";

const now = new Date("2026-09-18T12:00:00Z").getTime();
const ago = (ms: number) => new Date(now - ms).toISOString();

function member(over: Partial<MemberDTO>): MemberDTO {
  return {
    id: "m",
    name: "Builder",
    email: null,
    color: "#3fb0c8",
    emoji: null,
    role: "member",
    kind: "agent",
    listeningAt: null,
    ...over,
  };
}

describe("an agent that listens", () => {
  it("listens while the stream has touched the lease", () => {
    expect(isListening(ago(0), now)).toBe(true);
    expect(isListening(ago(LISTEN_LEASE_MS - 1), now)).toBe(true);
  });

  it("stops listening when the touches stop, with nobody to clean up", () => {
    expect(isListening(ago(LISTEN_LEASE_MS), now)).toBe(false);
    expect(isListening(ago(3_600_000), now)).toBe(false);
  });

  it("does not listen if it never opened the stream", () => {
    expect(isListening(null, now)).toBe(false);
    expect(isListening(undefined, now)).toBe(false);
  });

  it("names only the agents, in the members' order", () => {
    const members = [
      member({ id: "a", name: "Builder", listeningAt: ago(5_000) }),
      member({ id: "b", name: "Scribe", listeningAt: ago(LISTEN_LEASE_MS * 2) }),
      member({ id: "c", name: "Refiner", listeningAt: ago(1_000) }),
      // A person's value is always null, but the rule must not trust that.
      member({ id: "d", name: "Ada", kind: "human", listeningAt: ago(1_000) }),
    ];
    expect(listeningAgents(members, now).map((m) => m.name)).toEqual(["Builder", "Refiner"]);
  });
});

describe("a person on a task", () => {
  const said = (over: Partial<PresenceSaid>): PresenceSaid => ({
    clientId: "tab-1",
    userId: "ada",
    taskId: "t1",
    field: null,
    ...over,
  });

  function roomOf(...heard: [PresenceSaid, number][]): Room {
    let room: Room = {};
    for (const [s, at] of heard) room = mergePresence(room, s, at).room;
    return room;
  }

  it("calls a tab it never heard a stranger, and only the first time", () => {
    const first = mergePresence({}, said({}), now);
    expect(first.stranger).toBe(true);
    const again = mergePresence(first.room, said({ taskId: null }), now + 1_000);
    expect(again.stranger).toBe(false);
    expect(again.room["tab-1"]).toMatchObject({ taskId: null, heardAt: now + 1_000 });
  });

  it("keeps when a tab came to the task while it stays there", () => {
    let room = mergePresence({}, said({}), now).room;
    room = mergePresence(room, said({ field: "title" }), now + 25_000).room;
    expect(room["tab-1"].since).toBe(now);
    room = mergePresence(room, said({ taskId: "t2" }), now + 30_000).room;
    expect(room["tab-1"].since).toBe(now + 30_000);
  });

  it("drops a tab that has not been heard for the lease", () => {
    const room = roomOf(
      [said({ clientId: "old" }), now - LISTEN_LEASE_MS],
      [said({ clientId: "new" }), now - LISTEN_LEASE_MS + 1],
    );
    expect(Object.keys(expirePresence(room, now))).toEqual(["new"]);
  });

  it("hands back the same room when nothing expired", () => {
    const room = roomOf([said({}), now]);
    expect(expirePresence(room, now)).toBe(room);
  });

  it("shows two tabs of one person as one face", () => {
    const room = roomOf(
      [said({ clientId: "a1", userId: "ada" }), now],
      [said({ clientId: "a2", userId: "ada" }), now],
    );
    expect(whoSits(seatsOn(room, "t1", "me", now))).toEqual(["ada"]);
  });

  it("never shows my own face, from any of my tabs", () => {
    const room = roomOf(
      [said({ clientId: "m1", userId: "me" }), now],
      [said({ clientId: "a1", userId: "ada" }), now],
    );
    expect(whoSits(seatsOn(room, "t1", "me", now))).toEqual(["ada"]);
  });

  it("shows only the people on this task, in the order they came", () => {
    const room = roomOf(
      [said({ clientId: "b1", userId: "bo" }), now - 5_000],
      [said({ clientId: "a1", userId: "ada" }), now - 9_000],
      [said({ clientId: "c1", userId: "cy", taskId: "t2" }), now],
      [said({ clientId: "d1", userId: "di", taskId: null }), now],
    );
    expect(whoSits(seatsOn(room, "t1", "me", now))).toEqual(["ada", "bo"]);
  });

  it("does not show a tab whose lease ran out before the sweep came", () => {
    const room = roomOf([said({}), now - LISTEN_LEASE_MS]);
    expect(whoSits(seatsOn(room, "t1", "me", now))).toEqual([]);
  });

  it("names who types in one field, and nobody in another", () => {
    const room = roomOf(
      [said({ clientId: "a1", userId: "ada", field: "title" }), now],
      [said({ clientId: "b1", userId: "bo", field: checklistField("i1") }), now],
      [said({ clientId: "c1", userId: "cy" }), now],
    );
    expect(whoSits(seatsOn(room, "t1", "me", now), "title")).toEqual(["ada"]);
    expect(whoSits(seatsOn(room, "t1", "me", now), "checklist:i1")).toEqual(["bo"]);
    expect(whoSits(seatsOn(room, "t1", "me", now), checklistField("i2"))).toEqual([]);
    expect(whoSits(seatsOn(room, "t1", "me", now), "description")).toEqual([]);
  });

  it("drops the sign when the tab leaves the field", () => {
    const room = roomOf(
      [said({ clientId: "a1", userId: "ada", field: "title" }), now - 1_000],
      [said({ clientId: "a1", userId: "ada", field: null }), now],
    );
    expect(whoSits(seatsOn(room, "t1", "me", now), "title")).toEqual([]);
  });

  it("never signs my own field, from any of my tabs", () => {
    const room = roomOf([said({ clientId: "m2", userId: "me", field: "title" }), now]);
    expect(whoSits(seatsOn(room, "t1", "me", now), "title")).toEqual([]);
  });

  it("does not sign a field on another task, or for a tab that went quiet", () => {
    const room = roomOf(
      [said({ clientId: "a1", userId: "ada", taskId: "t2", field: "title" }), now],
      [said({ clientId: "b1", userId: "bo", field: "title" }), now - LISTEN_LEASE_MS],
    );
    expect(whoSits(seatsOn(room, "t1", "me", now), "title")).toEqual([]);
  });

  it("says who is editing in plain words", () => {
    expect(editingSaid([], "the title")).toBeNull();
    expect(editingSaid(["Anna"], "the title")).toBe("Anna is editing the title");
    expect(editingSaid(["Anna", "Ben"], "the title")).toBe("Anna and Ben are editing the title");
    expect(editingSaid(["Anna", "Ben", "Cy"], "this item")).toBe(
      "Anna, Ben and Cy are editing this item",
    );
  });
});

describe("the seats on one task", () => {
  const said = (clientId: string, userId: string, taskId: string, field: string | null = null) =>
    ({ clientId, userId, taskId, field }) satisfies PresenceSaid;

  it("are equal again when a tab only says where it already is", () => {
    let room: Room = {};
    room = mergePresence(room, said("a", "ada", "t1"), now - 1000).room;
    room = mergePresence(room, said("b", "bo", "t2"), now - 1000).room;
    const before = seatsOn(room, "t1", "me", now);
    const again = mergePresence(room, said("a", "ada", "t1"), now).room;
    const elsewhere = mergePresence(again, said("b", "bo", "t3"), now).room;
    expect(sameSeats(before, seatsOn(elsewhere, "t1", "me", now))).toBe(true);
  });

  it("change when somebody comes, starts typing or goes", () => {
    let room: Room = mergePresence({}, said("a", "ada", "t1"), now - 1000).room;
    const before = seatsOn(room, "t1", "me", now);
    room = mergePresence(room, said("a", "ada", "t1", "title"), now).room;
    const typing = seatsOn(room, "t1", "me", now);
    expect(sameSeats(before, typing)).toBe(false);
    expect(whoSits(typing, "title")).toEqual(["ada"]);
    room = mergePresence(room, said("a", "ada", "t2"), now).room;
    expect(seatsOn(room, "t1", "me", now)).toEqual([]);
  });

  it("leave out my own tabs and those past the lease", () => {
    let room: Room = mergePresence({}, said("a", "me", "t1"), now).room;
    room = mergePresence(room, said("b", "bo", "t1"), now - LISTEN_LEASE_MS).room;
    expect(seatsOn(room, "t1", "me", now)).toEqual([]);
  });
});
