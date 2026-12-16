import { describe, expect, it } from "vitest";
import {
  EVERYTHING,
  choiceSaid,
  narrows,
  readInboxChoice,
  sameChoice,
  toggleKind,
} from "@/lib/inbox-choice";

const IN = new Set(["p1", "p2"]);

describe("readInboxChoice", () => {
  it("reads nothing, junk and an array as everything", () => {
    for (const stored of [null, undefined, "mention", 3, ["mention"]]) {
      expect(readInboxChoice(stored, IN)).toEqual(EVERYTHING);
    }
  });

  it("keeps the kinds it knows, once each, in the chips' order", () => {
    expect(readInboxChoice({ kinds: ["ask", "likes", "mention", "ask", 4] }, IN).kinds).toEqual([
      "mention",
      "ask",
    ]);
  });

  it("drops a project the person is not in, and a who it does not know", () => {
    expect(readInboxChoice({ project: "p9", who: "robots" }, IN)).toEqual(EVERYTHING);
    expect(readInboxChoice({ project: "p2", who: "agent" }, IN)).toEqual({
      kinds: [],
      project: "p2",
      who: "agent",
    });
  });
});

describe("the words of a choice", () => {
  it("says nothing while it shows everything", () => {
    expect(narrows(EVERYTHING)).toBe(false);
    expect(choiceSaid(EVERYTHING, null)).toBeNull();
  });

  it("names the kinds, who acted and the project", () => {
    expect(choiceSaid({ kinds: ["mention", "assigned"], project: "p1", who: "all" }, "Docs")).toBe(
      "Mentions and Assigned to me only, in Docs",
    );
    expect(
      choiceSaid({ kinds: ["mention", "comment", "ask"], project: null, who: "all" }, null),
    ).toBe("Mentions, Comments and Agent asks only");
    expect(choiceSaid({ kinds: [], project: null, who: "agent" }, null)).toBe("By agents only");
    expect(choiceSaid({ kinds: ["comment"], project: "p1", who: "human" }, "Docs")).toBe(
      "Comments only, by people, in Docs",
    );
    expect(choiceSaid({ kinds: [], project: "p1", who: "all" }, "Docs")).toBe("In Docs only");
  });

  it("presses and lets go of a kind, keeping the chips' order", () => {
    const one = toggleKind(EVERYTHING, "ask");
    const two = toggleKind(one, "mention");
    expect(two.kinds).toEqual(["mention", "ask"]);
    expect(sameChoice(toggleKind(two, "ask"), toggleKind(EVERYTHING, "mention"))).toBe(true);
  });
});
