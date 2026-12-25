import { describe, expect, it } from "vitest";
import { concernOf, type ConcernMember } from "@/lib/concerns";

const ada: ConcernMember = { id: "ada", name: "Ada", kind: "human" };
const bob: ConcernMember = { id: "bob", name: "Bob", kind: "human" };
const cy: ConcernMember = { id: "cy", name: "Cy", kind: "human" };
const bot: ConcernMember = { id: "bot", name: "Scribe", kind: "agent" };
const members = [ada, bob, cy, bot];
const none = new Set<string>();

const pointers = (c: ReturnType<typeof concernOf>) => Object.fromEntries(c.pointers);
const follows = (c: ReturnType<typeof concernOf>) => Object.fromEntries(c.follows);

describe("who a line concerns", () => {
  it("a comment posted concerns each member it names, and they follow", () => {
    const c = concernOf(
      { actorId: "ada", texts: [{ before: "", after: "@Bob look" }], commentPosted: true },
      members,
      none,
    );
    expect(pointers(c)).toEqual({ bob: "mention" });
    expect(follows(c)).toEqual({ bob: "mentioned", ada: "commented" });
  });

  it("a comment posted concerns every follower but its author", () => {
    const c = concernOf(
      { actorId: "ada", texts: [{ before: "", after: "done" }], commentPosted: true },
      members,
      new Set(["ada", "bob", "cy"]),
    );
    expect(pointers(c)).toEqual({ bob: "comment", cy: "comment" });
  });

  it("mention wins over comment for a follower the comment names", () => {
    const c = concernOf(
      { actorId: "ada", texts: [{ before: "", after: "@Bob" }], commentPosted: true },
      members,
      new Set(["bob", "cy"]),
    );
    expect(pointers(c)).toEqual({ bob: "mention", cy: "comment" });
  });

  it("an edit concerns only whom it newly names, never the followers", () => {
    const kept = concernOf(
      { actorId: "ada", texts: [{ before: "@Bob hi", after: "@Bob hello" }] },
      members,
      new Set(["bob", "cy"]),
    );
    expect(pointers(kept)).toEqual({});
    const added = concernOf(
      { actorId: "ada", texts: [{ before: "@Bob hi", after: "@Bob and @Cy hi" }] },
      members,
      new Set(["bob"]),
    );
    expect(pointers(added)).toEqual({ cy: "mention" });
    expect(follows(added)).toEqual({ cy: "mentioned" });
  });

  it("a person set concerns that person, and a value set to oneself only follows", () => {
    expect(pointers(concernOf({ actorId: "ada", assigned: ["bob"] }, members, none))).toEqual({
      bob: "assigned",
    });
    const self = concernOf({ actorId: "ada", assigned: ["ada"] }, members, none);
    expect(pointers(self)).toEqual({});
    expect(follows(self)).toEqual({ ada: "set" });
  });

  it("a new task concerns whom it names before whom it sets", () => {
    const c = concernOf(
      {
        actorId: "ada",
        texts: [
          { before: "", after: "Fix it @Bob" },
          { before: "", after: "" },
        ],
        assigned: ["bob", "cy"],
      },
      members,
      none,
    );
    expect(pointers(c)).toEqual({ bob: "mention", cy: "assigned" });
    expect(follows(c)).toEqual({ bob: "mentioned", cy: "set" });
  });

  it("an ask concerns whom it asks, first of every reason", () => {
    const c = concernOf({ actorId: "bot", asked: ["ada"] }, members, new Set(["ada"]));
    expect(pointers(c)).toEqual({ ada: "ask" });
    expect(follows(c)).toEqual({});
  });

  it("the order of a tie is ask, mention, assigned, comment", () => {
    const c = concernOf(
      {
        actorId: null,
        asked: ["ada"],
        texts: [{ before: "", after: "@Ada @Bob" }],
        assigned: ["ada", "bob", "cy"],
        commentPosted: true,
      },
      members,
      new Set(["ada", "bob", "cy"]),
    );
    expect(pointers(c)).toEqual({ ada: "ask", bob: "mention", cy: "assigned" });
  });

  it("never the actor, never an agent, never somebody who is not a member", () => {
    const c = concernOf(
      {
        actorId: "ada",
        asked: ["ada", "gone"],
        texts: [{ before: "", after: "@Ada @Scribe" }],
        assigned: ["bot", "gone"],
        commentPosted: true,
      },
      members,
      new Set(["ada", "bot", "gone"]),
    );
    expect(pointers(c)).toEqual({});
    expect(follows(c)).toEqual({ ada: "mentioned" });
  });

  it("an agent's name is still the longer name, though the agent gets nothing", () => {
    const named = { id: "s", name: "Scribe Two", kind: "agent" };
    const short = { id: "sc", name: "Scribe", kind: "human" };
    const c = concernOf(
      { actorId: "ada", texts: [{ before: "", after: "@Scribe Two go" }] },
      [named, short],
      none,
    );
    expect(pointers(c)).toEqual({});
  });

  it("an import tells nobody, and the people it sets follow", () => {
    const c = concernOf({ actorId: "ada", followOnly: ["bob", "bot"] }, members, none);
    expect(pointers(c)).toEqual({});
    expect(follows(c)).toEqual({ bob: "set" });
  });
});
