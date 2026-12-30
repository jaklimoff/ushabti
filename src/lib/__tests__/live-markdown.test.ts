import { EditorSelection, EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { previewContextFor } from "../live-context";
import {
  focusIs,
  linkAt,
  livePreview,
  openAt,
  pieces,
  previewContext,
  type Piece,
} from "../live-markdown";
import type { TaskLinks } from "../task-keys";
import type { FileFacts } from "../uploads";

/** What the page tells the box; null tells it nothing. */
type Told = { files?: FileFacts[]; links?: TaskLinks } | null;

/** The words as the preview draws them: hidden stretches gone, widgets named.
    The box has the focus unless `unfocused` says nobody is in it. */
function drawn(doc: string, cursor?: number | EditorSelection, told: Told = {}, unfocused = false) {
  const made = EditorState.create({
    doc,
    selection: typeof cursor === "number" ? EditorSelection.cursor(cursor) : cursor,
    extensions: [
      livePreview(),
      told ? previewContext.of(previewContextFor(told.files ?? [], told.links ?? null)) : [],
    ],
  });
  const state = unfocused ? made : made.update({ effects: focusIs.of(true) }).state;
  const all = pieces(state);
  const cuts = all
    .filter(
      (p): p is Extract<Piece, { from: number }> =>
        p.kind !== "line" && p.kind !== "style" && p.kind !== "open",
    )
    .sort((a, b) => a.from - b.from);
  let out = "";
  let at = 0;
  for (const p of cuts) {
    if (p.from < at) continue;
    out += doc.slice(at, p.from);
    if (p.kind === "image") out += `<img ${p.src}>`;
    if (p.kind === "video") out += `<video ${p.src}>`;
    if (p.kind === "download") out += `<${p.words}>`;
    if (p.kind === "task") out += p.done ? "[✓]" : "[☐]";
    at = p.to;
  }
  return { text: out + doc.slice(at), all };
}

// The cursor sits at the end of a last, empty line, so no line above is active.
const away = (doc: string, told?: Told) => drawn(`${doc}\n\n`, doc.length + 2, told);

const FILE = "0a1b2c3d-0000-4000-8000-00000000000f";

describe("live preview", () => {
  it("hides the heading mark and sizes the line", () => {
    const { text, all } = away("## Plan");
    expect(text.trim()).toBe("Plan");
    expect(all).toContainEqual({ kind: "line", at: 0, style: "h2" });
  });

  it("hides bold, italic, strikethrough and inline code marks and keeps their style", () => {
    const { text, all } = away("**b** *i* ~~s~~ `c`");
    expect(text.trim()).toBe("b i s c");
    const styles = all.flatMap((p) => (p.kind === "style" ? [p.style] : []));
    expect(styles).toEqual(["strong", "em", "strike", "code"]);
  });

  it("shows the source on the line the cursor is on, and only there", () => {
    const doc = "**one**\n**two**";
    expect(drawn(doc, 3).text).toBe("**one**\ntwo");
    expect(drawn(doc, 11).text).toBe("one\n**two**");
  });

  it("shows no source at all while nobody is in the box", () => {
    const doc = "## Plan\n**one**\n**two**";
    expect(drawn(doc, 0, {}, true).text).toBe("Plan\none\ntwo");
    expect(drawn(doc, EditorSelection.single(0, doc.length), {}, true).text).toBe("Plan\none\ntwo");
  });

  it("draws a link as its words", () => {
    expect(away("see [the docs](https://x.y/z) now").text.trim()).toBe("see the docs now");
  });

  it("draws an attachment as an image, and leaves any other image as words", () => {
    expect(away(`![a](/api/attachments/${FILE})`).text.trim()).toBe(
      `<img /api/attachments/${FILE}>`,
    );
    expect(away("![a](https://evil.example/x.png)").text.trim()).toBe(
      "![a](https://evil.example/x.png)",
    );
  });

  it("draws a sized image of this board at its width, and its source on the caret's line", () => {
    const tag = `<img src="/api/attachments/${FILE}" alt="a" width="240">`;
    const quiet = away(tag);
    expect(quiet.text.trim()).toBe(`<img /api/attachments/${FILE}>`);
    expect(quiet.all).toContainEqual({
      kind: "image",
      from: 0,
      to: tag.length,
      src: `/api/attachments/${FILE}`,
      alt: "a",
      width: 240,
    });
    // Inside a line of words, too.
    const inline = away(`see ${tag} here`);
    expect(inline.text.trim()).toBe(`see <img /api/attachments/${FILE}> here`);
    expect(drawn(tag, 0).text).toBe(tag);
    // Another address stays words, as `![]()` does.
    const outside = `<img src="https://evil.example/x.png" width="240">`;
    expect(away(outside).text.trim()).toBe(outside);
  });

  it("draws an image whose name reads as a mail address", () => {
    // "14@2x.png" is mail to the autolinker, and it is not the address.
    expect(away(`![Shot at 18.28.14@2x.png](/api/attachments/${FILE})`).text.trim()).toBe(
      `<img /api/attachments/${FILE}>`,
    );
  });

  it("fetches no file at all when the page told it nothing", () => {
    const image = `![a](/api/attachments/${FILE})`;
    expect(away(image, null).text.trim()).toBe(image);
  });

  it("draws a task item as a tick box", () => {
    expect(away("- [ ] open\n- [x] shut").text.trim()).toBe("[☐] open\n[✓] shut");
  });

  it("hides the fences of a code block and leaves the code as it is", () => {
    const { text, all } = away("```js\nconst a = **1**;\n```");
    expect(text.trim()).toBe("const a = **1**;");
    expect(all.filter((p) => p.kind === "line").map((p) => p.kind === "line" && p.style)).toEqual([
      "fence",
      "code",
      "fence",
      "gap",
    ]);
  });

  it("an empty text has no gap: its one line holds the placeholder", () => {
    expect(drawn("", 0, {}, true).all).toEqual([]);
    /* Between two paragraphs an empty line is still the gap. */
    expect(drawn("a\n\nb", 0, {}, true).all).toContainEqual({ kind: "line", at: 2, style: "gap" });
  });

  it("shows the fences while the cursor is inside the block", () => {
    const doc = "```js\ncode\n```";
    expect(drawn(doc, 8).text).toBe(doc);
  });

  it("leaves a table as plain source", () => {
    const table = "| a | b |\n| - | - |\n| **1** | 2 |";
    expect(away(table).text.trim()).toBe(table);
  });

  it("strikes a single tilde, as marked does, and leaves a tilde that is not closed", () => {
    const { text, all } = away("~one~ and ~~two~~ and ~a~~");
    expect(text.trim()).toBe("one and two and ~a~~");
    expect(all.filter((p) => p.kind === "style").map((p) => p.kind === "style" && p.style)).toEqual(
      ["strike", "strike"],
    );
  });

  it("shows the marks of every line a selection touches", () => {
    const doc = "**one**\n**two**\n**three**";
    expect(drawn(doc, EditorSelection.single(2, 10)).text).toBe("**one**\n**two**\nthree");
  });

  it("draws a file by its mime in the task's list: a player, or its name and size", () => {
    const video = { id: FILE, name: "clip.mp4", mime: "video/mp4", size: 10 };
    expect(away(`![clip](/api/attachments/${FILE})`, { files: [video] }).text.trim()).toBe(
      `<video /api/attachments/${FILE}>`,
    );
    const pdf = { id: FILE, name: "plan.pdf", mime: "application/pdf", size: 2048 };
    expect(away(`![plan](/api/attachments/${FILE})`, { files: [pdf] }).text.trim()).toBe(
      "<plan.pdf (2 KiB)>",
    );
  });

  it("draws the key of a known task as a link, and leaves code and unknown keys alone", () => {
    const links = { projectId: "p1", projectKey: "USH", keys: ["USH-1"] };
    const { all } = away("see ush-1, `USH-1`, [x](/USH-1) and USH-2", { links });
    const keys = all.filter((p) => p.kind === "key");
    expect(keys).toEqual([{ kind: "key", from: 4, to: 9, key: "USH-1", href: "/p/p1?task=USH-1" }]);
  });

  it("draws a key the board can say more about as a chip, but on the caret's line as its link", () => {
    const facts = new Map([["USH-1", { title: "One", state: "open" as const, accent: null }]]);
    const links = { projectId: "p1", projectKey: "USH", keys: ["USH-1"], facts };
    const doc = "see ush-1\nand USH-1";
    const { all } = drawn(doc, doc.length, { links });
    expect(all.filter((p) => p.kind === "chip" || p.kind === "key")).toEqual([
      { kind: "chip", from: 4, to: 9, key: "USH-1", written: "ush-1", facts: facts.get("USH-1") },
      { kind: "key", from: 14, to: 19, key: "USH-1", href: "/p/p1?task=USH-1" },
    ]);
    // Only the chip opens on a press: the caret's line is being typed into.
    expect(all.filter((p) => p.kind === "open").map((p) => p.kind === "open" && p.from)).toEqual([
      4,
    ]);
  });

  it("draws the marks inside a link's words, as the page does", () => {
    const { text, all } = away("[another *one*](/x)");
    expect(text.trim()).toBe("another one");
    expect(all.flatMap((p) => (p.kind === "style" ? [p.style] : []))).toEqual(["link", "em"]);
  });

  it("keeps the last line of a fence nobody closed, as code", () => {
    // A quote ends the fence inside it, so the cursor below is outside it.
    const { text, all } = away("> ```\n> const a = 1;\n> const b = 2;");
    expect(text.trim()).toBe("> const a = 1;\n> const b = 2;");
    expect(all.flatMap((p) => (p.kind === "line" ? [p.style] : []))).toEqual([
      "fence",
      "code",
      "code",
      "gap",
    ]);
  });

  const lines = (all: Piece[]) => all.flatMap((p) => (p.kind === "line" ? [[p.at, p.style]] : []));

  it("draws a blank line between two blocks as the page's gap, not a full line", () => {
    const doc = "one\n\ntwo\n\nthree";
    expect(lines(drawn(doc, 0).all)).toEqual([
      [4, "gap"],
      [9, "gap"],
    ]);
  });

  it("folds a run of blank lines into the one gap the page draws", () => {
    const doc = "one\n\n\n\ntwo";
    expect(lines(drawn(doc, 0).all)).toEqual([
      [4, "gap"],
      [5, "folded"],
      [6, "folded"],
    ]);
    // The cursor's blank line is whole, and the run starts again under it.
    expect(lines(drawn(doc, 5).all)).toEqual([
      [4, "gap"],
      [6, "gap"],
    ]);
  });

  it("says which folded lines a heading's gap holds", () => {
    expect(lines(drawn("# a\n\n\n\n# b", 0).all)).toEqual([
      [0, "h1"],
      [7, "h1"],
      [4, "gap"],
      [5, "folded-under-heading"],
      [6, "folded-under-heading"],
    ]);
    // A run under a paragraph folds as before, though a heading follows it.
    expect(lines(drawn("a\n\n\n# b", 0).all)).toEqual([
      [4, "h1"],
      [2, "gap"],
      [3, "folded"],
    ]);
  });

  it("leaves a blank line inside an indented code block as code", () => {
    expect(lines(drawn("x\n\n    a\n\n    b", 0).all)).toEqual([[2, "gap"]]);
  });

  it("gives a blank line its full height back while the cursor is on it", () => {
    const doc = "one\n\ntwo";
    expect(lines(drawn(doc, 4).all)).toEqual([]);
  });

  it("leaves a blank line inside a code block as code", () => {
    const { all } = drawn("x\n```\na\n\nb\n```", 0);
    expect(lines(all)).toEqual([
      [2, "fence"],
      [6, "code"],
      [8, "code"],
      [9, "code"],
      [11, "fence"],
    ]);
  });

  it("styles the code between the backticks, so the marks sit beside its box", () => {
    const doc = "see `c` now";
    const style = (all: Piece[]) => all.find((p) => p.kind === "style");
    expect(style(drawn(doc, 0).all)).toEqual({ kind: "style", from: 5, to: 6, style: "code" });
    expect(drawn(doc, 0).text).toBe("see `c` now");
    expect(style(away(doc).all)).toEqual({ kind: "style", from: 5, to: 6, style: "code" });
  });

  describe("a click on a drawn link", () => {
    const at = (doc: string, word: string, told?: Told) => {
      const { all } = away(doc, told);
      const state = EditorState.create({
        doc: `${doc}\n\n`,
        selection: EditorSelection.cursor(doc.length + 2),
        extensions: [
          livePreview(),
          previewContext.of(previewContextFor(told?.files ?? [], told?.links ?? null)),
        ],
      });
      return { all, target: openAt(state, doc.indexOf(word)) };
    };

    it("opens a link's address from its words", () => {
      expect(at("see [the docs](https://x.y/z) now", "docs").target).toEqual({
        href: "https://x.y/z",
      });
    });

    it("opens a link's address when its words hold an address too", () => {
      const doc = "see [mail a@b.co](https://x.y/z) now";
      expect(at(doc, "mail").target).toEqual({ href: "https://x.y/z" });
      const state = EditorState.create({
        doc: `${doc}\n\n`,
        selection: EditorSelection.cursor(doc.length + 2),
        extensions: [livePreview(), previewContext.of(previewContextFor([], null))],
      });
      expect(linkAt(state, doc.indexOf("mail"))?.end).toBe(doc.indexOf(") now"));
    });

    it("draws a bare address as a link that opens", () => {
      const { all, target } = at("go to https://x.y/a now", "x.y");
      expect(all).toContainEqual({ kind: "style", from: 6, to: 19, style: "link" });
      expect(target).toEqual({ href: "https://x.y/a" });
      expect(at("www.x.y here", "x.y").target).toEqual({ href: "http://www.x.y" });
    });

    it("opens a task by its key", () => {
      const links = { projectId: "p1", projectKey: "USH", keys: ["USH-1"] };
      expect(at("see ush-1 now", "ush-1", { links }).target).toEqual({ key: "USH-1" });
    });

    it("opens a file drawn as a download", () => {
      const pdf = { id: FILE, name: "plan.pdf", mime: "application/pdf", size: 2048 };
      expect(at(`![plan](/api/attachments/${FILE})`, "![", { files: [pdf] }).target).toEqual({
        href: `/api/attachments/${FILE}`,
      });
    });

    it("opens nothing on the caret's line, where a link is its source", () => {
      const links = { projectId: "p1", projectKey: "USH", keys: ["USH-1"] };
      const doc = "[a](https://x.y) USH-1 https://x.y/b";
      const away = EditorState.create({
        doc,
        selection: EditorSelection.cursor(0),
        extensions: [livePreview(), previewContext.of(previewContextFor([], links))],
      });
      const state = away.update({ effects: focusIs.of(true) }).state;
      expect(pieces(state).filter((p) => p.kind === "open")).toEqual([]);
      for (const word of ["a]", "USH-1", "x.y/b"])
        expect(openAt(state, doc.indexOf(word))).toBe(null);
      // With nobody in the box, the caret's line is drawn, so its links open.
      expect(openAt(away, doc.indexOf("USH-1"))).toEqual({ key: "USH-1" });
    });

    it("opens nothing in plain words", () => {
      expect(at("just words", "words").target).toBe(null);
    });
  });
});
