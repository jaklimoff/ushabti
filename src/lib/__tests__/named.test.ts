import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { mentionPattern, type Nameable, namedIn, newlyNamed } from "@/lib/named";

/* `board.mjs` cannot import from `src`, so its own pattern is read out of
   the file and run here, beside the server's, on the same words. */
const BOARD_MJS = readFileSync(
  path.resolve(process.cwd(), "examples/skill/ushabti/board.mjs"),
  "utf8",
);
const watcherPattern: (name: string) => string = (() => {
  const escape = BOARD_MJS.match(/function escapeRegExp\(text\) \{[\s\S]*?\n\}/)![0];
  const pattern = BOARD_MJS.match(/const mentionPattern = [\s\S]*?;\n/)![0];
  return new Function(`${escape}\n${pattern}\nreturn mentionPattern;`)();
})();

const ada = { id: "ada", name: "Ada" };
const lovelace = { id: "lovelace", name: "Ada Lovelace" };
const grace = { id: "grace", name: "Grace" };
const grace2 = { id: "grace2", name: "grace" };

const ids = (s: Set<string>) => [...s].sort();

describe("the name pattern", () => {
  it("is the watcher's: an @ not inside a word, the name, not more of a word", () => {
    expect(mentionPattern("Ada").source).toBe(watcherPattern("Ada"));
    expect(mentionPattern("Ada").flags).toContain("i");
    expect(mentionPattern("Ada").flags).toContain("u");
  });

  it("is the watcher's flags too, in every place the watcher builds it", () => {
    const flags = [...BOARD_MJS.matchAll(/new RegExp\(mentionPattern\([^)]*\), "(\w+)"\)/g)];
    expect(flags.length).toBeGreaterThan(0);
    for (const [, f] of flags) expect(f).toContain("u");
  });

  it("reads a word of any alphabet whole, on the page and in the watcher", () => {
    const yan = { id: "yan", name: "Ян" };
    const ann = { id: "ann", name: "Ann" };
    const cases: [string, Nameable, boolean][] = [
      ["@Яна привет", yan, false],
      ["@Ивану", { id: "ivan", name: "Иван" }, false],
      ["@Anné look", ann, false],
      ["@Ann\u0301 look", ann, false],
      ["@Ян, глянь", yan, true],
      ["(@Ян) и всё", yan, true],
      ["@ян.", yan, true],
      ["анна@Ян.рф", yan, false],
      ["анна@Яна.рф", { id: "yana", name: "Яна" }, false],
      ["@Ян2", yan, false],
      ["@Ян_x", yan, false],
    ];
    for (const [text, who, named] of cases) {
      expect(ids(namedIn(text, [who])), text).toEqual(named ? [who.id] : []);
      expect(new RegExp(watcherPattern(who.name), "iu").test(text), `watcher: ${text}`).toBe(named);
    }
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
