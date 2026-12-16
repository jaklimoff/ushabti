import { describe, expect, it } from "vitest";
import { mentionPattern, namedIn, newlyNamed } from "@/lib/named";

const ada = { id: "ada", name: "Ada" };
const lovelace = { id: "lovelace", name: "Ada Lovelace" };
const grace = { id: "grace", name: "Grace" };
const grace2 = { id: "grace2", name: "grace" };

const ids = (s: Set<string>) => [...s].sort();

describe("the name pattern", () => {
  it("is the watcher's: an @ not inside a word, the name, not more of a word", () => {
    expect(mentionPattern("Ada").source).toBe("(?<![\\w-])@Ada(?![\\w-])");
    expect(mentionPattern("Ada").flags).toContain("i");
  });

  it("matches in any case, and at the start, the end and beside punctuation", () => {
    expect(ids(namedIn("@ada please", [ada]))).toEqual(["ada"]);
    expect(ids(namedIn("ask @ADA", [ada]))).toEqual(["ada"]);
    expect(ids(namedIn("(@Ada), thanks", [ada]))).toEqual(["ada"]);
  });

  it("does not match inside a longer word", () => {
    expect(ids(namedIn("@Adam", [ada]))).toEqual([]);
    expect(ids(namedIn("@Ada-bot", [ada]))).toEqual([]);
    expect(ids(namedIn("x-@Ada", [ada]))).toEqual([]);
  });

  it("an email address names nobody", () => {
    expect(ids(namedIn("write to bob@Ada.com", [ada]))).toEqual([]);
    expect(ids(namedIn("grace@example.com", [grace]))).toEqual([]);
  });

  it("a code span and a code block still count", () => {
    expect(ids(namedIn("see `@Ada`", [ada]))).toEqual(["ada"]);
    expect(ids(namedIn("```\n@Grace\n```", [grace]))).toEqual(["grace"]);
  });

  it("the longer of two names wins at one @", () => {
    expect(ids(namedIn("@Ada Lovelace look", [ada, lovelace]))).toEqual(["lovelace"]);
    expect(ids(namedIn("@Ada look", [ada, lovelace]))).toEqual(["ada"]);
    expect(ids(namedIn("@Ada Lovelace and @Ada", [ada, lovelace]))).toEqual(["ada", "lovelace"]);
  });

  it("two members with one name are both named", () => {
    expect(ids(namedIn("@Grace", [grace, grace2]))).toEqual(["grace", "grace2"]);
  });

  it("a name with the signs of a pattern is read as plain letters", () => {
    const odd = { id: "odd", name: "A.B (x)" };
    expect(ids(namedIn("@A.B (x) hi", [odd]))).toEqual(["odd"]);
    expect(ids(namedIn("@AxB (x) hi", [odd]))).toEqual([]);
  });

  it("newly named is who the text names now and did not before", () => {
    expect(ids(newlyNamed("@Ada", "@Ada and @Grace", [ada, grace]))).toEqual(["grace"]);
    expect(ids(newlyNamed("@Ada", "@Ada, again", [ada, grace]))).toEqual([]);
  });
});
