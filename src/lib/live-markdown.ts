import {
  defineLanguageFacet,
  ensureSyntaxTree,
  Language,
  LanguageSupport,
  syntaxTree,
} from "@codemirror/language";
import { GFM, parser, type MarkdownConfig } from "@lezer/markdown";
import {
  Annotation,
  EditorState,
  Facet,
  Prec,
  RangeSet,
  RangeSetBuilder,
  StateEffect,
  StateField,
  type Extension,
} from "@codemirror/state";
import { Decoration, EditorView, keymap, WidgetType, type DecorationSet } from "@codemirror/view";
// Types only: the rules they name are handed in, so this chunk imports none of them.
import type { KeyFacts } from "./key-chips";
import type { MentionChip } from "./mention-chips";
import type { KeyLink } from "./task-keys";
import type { FileLook } from "./uploads";
import { watchVideo } from "./video-fallback";
import { imageTagsIn, MIN_WIDTH, sizedSource, widthFor } from "./image-size";

/**
 * Obsidian's Live Preview, on our own: the source is always the markdown, and
 * the marks hide on every line but the ones the cursor is on.
 *
 * The parser is Lezer's markdown with GFM, which is what marked reads with
 * `gfm`. It is built here and not taken from `@codemirror/lang-markdown`,
 * which brings HTML, CSS and JavaScript highlighting and autocomplete along:
 * 77 KB gzipped that a description never uses.
 * `breaks` changes nothing here, because a line of source is a line on the
 * screen either way. Tables stay plain on purpose.
 *
 * `pieces()` decides and draws nothing, so a test can ask it what a line will
 * look like; `livePreview()` turns the answer into decorations.
 */

/** One thing the preview does to a stretch of the source. */
export type Piece =
  | { kind: "hide"; from: number; to: number }
  | { kind: "style"; from: number; to: number; style: Style }
  | { kind: "line"; at: number; style: LineStyle }
  | {
      kind: "image";
      from: number;
      to: number;
      src: string;
      alt: string;
      /** Set by an `<img width>`, the one way Markdown carries a size. */
      width?: number;
    }
  | { kind: "video"; from: number; to: number; src: string; name: string }
  | { kind: "download"; from: number; to: number; src: string; words: string }
  /** A file the board took away: one quiet line, and nothing to open. */
  | { kind: "removed"; from: number; to: number; words: string }
  | { kind: "key"; from: number; to: number; key: string; href: string }
  /** A key the board can say more about, away from the caret: its chip. */
  | { kind: "chip"; from: number; to: number; key: string; written: string; facts: KeyFacts }
  | { kind: "mention"; from: number; to: number; chip: MentionChip }
  | { kind: "task"; from: number; to: number; done: boolean }
  | { kind: "open"; from: number; to: number; target: Target };

/** What a click on a drawn link opens: a task of the board, or an address. */
export type Target = { key: string } | { href: string };

export type Style = "strong" | "em" | "strike" | "code" | "link";
export type LineStyle =
  | "h1"
  | "h2"
  | "h3"
  | "h4"
  | "h5"
  | "h6"
  | "code"
  | "fence"
  | "gap"
  | "folded"
  | "folded-under-heading";

/**
 * What the page knows when it draws the same words: how a file looks, and
 * which keys are links. `previewContextFor()` in `live-context.ts` builds it
 * from the page's own rules. This file imports none of them, so the editor's
 * chunk shares no module with the board page.
 */
export type PreviewContext = {
  /** Null for an address the box must not fetch. */
  fileAt: (src: string) => FileLook | null;
  keysIn: (text: string) => KeyLink[];
  /** Opens the task a key names, as a click on the key does on the page. */
  openKey: (key: string) => void;
  /** The members the text names, by the server's rule. Optional: none is no chip. */
  mentionsIn?: (text: string) => MentionChip[];
  /** A chip as the page draws it. */
  drawMention?: (chip: MentionChip) => HTMLElement;
  /** A key's chip as the page draws it. */
  drawKey?: (key: string, written: string, facts: KeyFacts) => HTMLElement;
  /** An image of this board wears a corner that sizes it: the description's box only. */
  sizes?: boolean;
};

/* With nothing said, no file is drawn and no key is a link: the box fetches
   nothing it was not told is ours. */
export const previewContext = Facet.define<PreviewContext, PreviewContext>({
  combine: (values) => values[0] ?? { fileAt: () => null, keysIn: () => [], openKey: () => {} },
});

const INLINE: Record<string, Style> = {
  StrongEmphasis: "strong",
  Emphasis: "em",
  Strikethrough: "strike",
  Link: "link",
};

/* Where a key stays words on the page too: code is quoted, and a link inside
   a link is two answers to one click. */
const QUIET_KEYS = new Set([
  "InlineCode",
  "FencedCode",
  "CodeBlock",
  "Link",
  "Image",
  "Autolink",
  "URL",
  /* Raw HTML is drawn as written on the page, and holds no key. */
  "HTMLTag",
  "HTMLBlock",
]);

const PUNCTUATION = /[\p{S}\p{P}]/u;
const SingleTildeDelim = { resolve: "Strikethrough", mark: "StrikethroughMark" };

/**
 * marked with `gfm` strikes `~one~` as well as `~~two~~`, and Lezer's GFM
 * only the second. The page and the box must read the same words the same,
 * so the box learns the single tilde. Its delimiter is its own, so one tilde
 * never closes two, as in marked.
 */
const SingleTilde: MarkdownConfig = {
  parseInline: [
    {
      name: "SingleTilde",
      parse(cx, next, pos) {
        if (next !== 126 || cx.char(pos + 1) === 126 || cx.char(pos - 1) === 126) return -1;
        const before = cx.slice(pos - 1, pos);
        const after = cx.slice(pos + 1, pos + 2);
        const sBefore = /\s|^$/.test(before);
        const sAfter = /\s|^$/.test(after);
        const pBefore = PUNCTUATION.test(before);
        const pAfter = PUNCTUATION.test(after);
        return cx.addDelimiter(
          SingleTildeDelim,
          pos,
          pos + 1,
          !sAfter && (!pAfter || sBefore || pBefore),
          !sBefore && (!pBefore || sAfter || pAfter),
        );
      },
      after: "Strikethrough",
    },
  ],
};

/** The editor's parser, which the parser comparison test reads too. */
export const markdownParser = parser.configure([GFM, SingleTilde]);

/**
 * A write the drawn words made themselves: a corner dragged, a width keyed in.
 * Made while nobody is in the box, it is a whole edit at once, so the box
 * hands it over as it would on a blur.
 */
export const drawnWrite = Annotation.define<boolean>();

/** The box took the focus, or lost it. */
export const focusIs = StateEffect.define<boolean>();

/* Whether somebody is in the box. A box nobody is in has no caret to show
   the source of, so every line reads rendered: the description is always its
   editor, and a click must change no line but the one it lands on. A state
   with no such field, as a test builds, reads as one with the focus. */
const inBox = StateField.define<boolean>({
  create: () => false,
  update: (was, tr) => tr.effects.reduce((v, e) => (e.is(focusIs) ? e.value : v), was),
});

/** The lines any part of the selection touches. Those show their source. */
function activeLines(state: EditorState): Set<number> {
  const lines = new Set<number>();
  if (state.field(inBox, false) === false) return lines;
  for (const range of state.selection.ranges) {
    const last = state.doc.lineAt(range.to).number;
    for (let n = state.doc.lineAt(range.from).number; n <= last; n++) lines.add(n);
  }
  return lines;
}

export function pieces(state: EditorState): Piece[] {
  const out: Piece[] = [];
  const active = activeLines(state);
  const context = state.facet(previewContext);
  const doc = state.doc;
  const lineOf = (pos: number) => doc.lineAt(pos).number;
  const quiet = (from: number, to: number) => {
    for (let n = lineOf(from); n <= lineOf(to); n++) if (active.has(n)) return false;
    return true;
  };
  const noKeys: Array<[number, number]> = [];
  const codeLines = new Set<number>();
  const headingLines = new Set<number>();
  /* A description is short, so the whole tree is parsed at once. A long one
     falls back to what the background parse has. */
  const tree = ensureSyntaxTree(state, doc.length, 50) ?? syntaxTree(state);

  tree.iterate({
    enter: (node) => {
      const { name, from, to } = node;
      if (QUIET_KEYS.has(name)) noKeys.push([from, to]);
      const heading = /^ATXHeading([1-6])$/.exec(name);
      if (heading) {
        headingLines.add(doc.lineAt(from).number);
        out.push({ kind: "line", at: doc.lineAt(from).from, style: `h${heading[1]}` as LineStyle });
        return;
      }
      if (name === "HeaderMark") {
        // "# " goes as one, so the heading does not start with a space.
        const end = doc.sliceString(to, to + 1) === " " ? to + 1 : to;
        if (node.node.parent?.name.startsWith("ATXHeading") && quiet(from, end))
          out.push({ kind: "hide", from, to: end });
        return;
      }
      if (name === "FencedCode") {
        const open = quiet(from, to);
        /* A fence nobody closed runs to the end of the text, and its last
           line is code, not a fence. */
        const marks = node.node.getChildren("CodeMark");
        const closed = marks.length >= 2 && lineOf(marks[marks.length - 1].from) === lineOf(to);
        for (let n = lineOf(from); n <= lineOf(to); n++) {
          const line = doc.line(n);
          codeLines.add(n);
          const edge = n === lineOf(from) || (closed && n === lineOf(to));
          out.push({ kind: "line", at: line.from, style: edge && open ? "fence" : "code" });
          if (edge && open && line.to > line.from)
            out.push({ kind: "hide", from: line.from, to: line.to });
        }
        // Nothing inside a fence is markdown.
        return false;
      }
      if (name === "Table") return false;
      if (name === "CodeBlock") {
        // An indented block keeps its blank lines as code, as the page does.
        for (let n = lineOf(from); n <= lineOf(to); n++) codeLines.add(n);
        return false;
      }
      if (name === "InlineCode") {
        /* The box is the code alone, so the backticks of the cursor's line
           stand beside it rather than inside it. */
        const marks = node.node.getChildren("CodeMark");
        const inner = marks.length >= 2 ? [marks[0].to, marks[marks.length - 1].from] : [from, to];
        if (inner[1] > inner[0])
          out.push({ kind: "style", from: inner[0], to: inner[1], style: "code" });
        return;
      }
      const style = INLINE[name];
      if (style) out.push({ kind: "style", from, to, style });
      if (name === "EmphasisMark" || name === "StrikethroughMark" || name === "CodeMark") {
        if (quiet(from, to)) out.push({ kind: "hide", from, to });
        return;
      }
      if (name === "Link" && quiet(from, to)) {
        /* "[words](url)": the bracket in front, and everything from the
           closing bracket on. */
        const marks = node.node.getChildren("LinkMark");
        if (marks.length >= 2) {
          out.push({ kind: "hide", from: marks[0].from, to: marks[0].to });
          out.push({ kind: "hide", from: marks[1].from, to });
          const url = addressOf(node.node);
          const href = url ? doc.sliceString(url.from, url.to).replace(/^<(.*)>$/, "$1") : "";
          if (href && marks[1].from > marks[0].to)
            out.push({ kind: "open", from: marks[0].to, to: marks[1].from, target: { href } });
        }
        // The words of a link are markdown too: "[a *b*](x)" draws b in italics.
        return;
      }
      if (name === "Image") {
        const url = addressOf(node.node);
        const src = url ? doc.sliceString(url.from, url.to) : "";
        const look = quiet(from, to) ? context.fileAt(src) : null;
        if (look?.kind === "image") {
          const marks = node.node.getChildren("LinkMark");
          const alt = marks.length >= 2 ? doc.sliceString(marks[0].to, marks[1].from) : "";
          out.push({ kind: "image", from, to, src, alt });
        }
        if (look?.kind === "video") out.push({ kind: "video", from, to, src, name: look.name });
        if (look?.kind === "download")
          out.push({ kind: "download", from, to, src, words: look.words });
        if (look?.kind === "removed") out.push({ kind: "removed", from, to, words: look.words });
        return false;
      }
      if (name === "HTMLTag" || name === "HTMLBlock") {
        /* A sized image is the one tag the box draws, and only for a file of
           this board, as `![]()` is. */
        for (const tag of imageTagsIn(doc.sliceString(from, to))) {
          const at = from + tag.index;
          const end = at + tag.written.length;
          if (!quiet(at, end)) continue;
          const look = context.fileAt(tag.src);
          if (look?.kind === "removed") {
            out.push({ kind: "removed", from: at, to: end, words: look.words });
            continue;
          }
          if (look?.kind !== "image") continue;
          const piece: Piece = { kind: "image", from: at, to: end, src: tag.src, alt: tag.alt };
          if (tag.width !== null) piece.width = tag.width;
          out.push(piece);
        }
        return false;
      }
      if (name === "URL") {
        // A bare address is a link on the page, as GFM makes it.
        const parent = node.node.parent?.name;
        if (parent === "Link" || parent === "Image" || parent === "LinkReference") return;
        out.push({ kind: "style", from, to, style: "link" });
        if (quiet(from, to))
          out.push({
            kind: "open",
            from,
            to,
            target: { href: bareHref(doc.sliceString(from, to)) },
          });
        return;
      }
      if (name === "TaskMarker") {
        const text = doc.sliceString(from, to);
        if (quiet(from, to)) {
          // The "- " goes with the box, so the line opens with the box.
          const item = node.node.parent?.parent;
          const mark = item?.getChild("ListMark");
          if (mark) out.push({ kind: "hide", from: mark.from, to: from });
          out.push({ kind: "task", from, to, done: /x/i.test(text) });
        }
        return;
      }
    },
  });
  /* A blank line is the gap between two blocks on the page, so it draws as
     that gap. The page draws one gap for a run of them, so the rest fold away.
     The cursor's own blank line stays whole, to be typed into. A run under a
     heading says so on its folded lines: CSS cannot look past them to see the
     heading above the next one. */
  const blank = (n: number) => !codeLines.has(n) && !doc.line(n).text.trim();
  let underHeading = false;
  /* The one line of an empty text is between no two blocks. It holds the
     placeholder, which a gap would cut. */
  const gaps = doc.lines > 1 ? doc.lines : 0;
  for (let n = 1; n <= gaps; n++) {
    if (active.has(n) || !blank(n)) continue;
    const folded = n > 1 && blank(n - 1) && !active.has(n - 1);
    if (!folded) underHeading = headingLines.has(n - 1);
    const style = !folded ? "gap" : underHeading ? "folded-under-heading" : "folded";
    out.push({ kind: "line", at: doc.line(n).from, style });
  }
  // A key in code or in a link stays words, as `renderMarkdown()` leaves it.
  /* A key is a chip with its title away from the caret. The caret's line
     shows the key as the link it is, so it can be typed into. */
  for (const { index: from, written, key, href, facts } of context.keysIn(doc.toString())) {
    const to = from + written.length;
    if (noKeys.some(([a, b]) => from < b && to > a)) continue;
    const away = quiet(from, to);
    if (away && facts) out.push({ kind: "chip", from, to, key, written, facts });
    else out.push({ kind: "key", from, to, key, href });
    if (away) out.push({ kind: "open", from, to, target: { key } });
  }
  /* A name is a chip on every line, the caret's too, because a chip is how
     the box says the name is whole. In code it stays code, as on the page. */
  for (const chip of context.mentionsIn?.(doc.toString()) ?? []) {
    const from = chip.index;
    const to = from + chip.written.length;
    if (noKeys.some(([a, b]) => from < b && to > a)) continue;
    out.push({ kind: "mention", from, to, chip });
  }
  return out;
}

/** The address marked makes of a bare one: "www." is the web, an "@" is mail. */
function bareHref(written: string): string {
  if (/^[a-z][\w+.-]*:/i.test(written)) return written;
  if (/^www\./i.test(written)) return `http://${written}`;
  return written.includes("@") ? `mailto:${written}` : written;
}

/**
 * What a click at `pos` opens: a link drawn as a link, which is never one on
 * the caret's line, where a link is its source.
 */
export function openAt(state: EditorState, pos: number): Target | null {
  return linkAt(state, pos)?.target ?? null;
}

/** A link as it is drawn, and where Edit puts the caret to change it. */
export type DrawnLink = { from: number; to: number; target: Target; end: number };

/**
 * The drawn link at `pos`. Its `end` is the end of the address of a
 * `[words](url)` or a file, and the end of a key or a bare address, so the
 * next key typed goes into what the link points at.
 */
export function linkAt(state: EditorState, pos: number): DrawnLink | null {
  const all = pieces(state);
  const hit = (p: { from: number; to: number }) => p.from <= pos && pos < p.to;
  for (const p of all)
    if (p.kind === "open" && hit(p))
      return { from: p.from, to: p.to, target: p.target, end: addressEnd(state, "Link", p) };
  for (const p of all)
    if (p.kind === "download" && hit(p))
      return {
        from: p.from,
        to: p.to,
        target: { href: p.src },
        end: addressEnd(state, "Image", p),
      };
  return null;
}

/* The words of "[words](url)" start one past the Link, and a file is the
   whole Image. A key and a bare address are their own address. */
type SyntaxNode = ReturnType<typeof syntaxTree>["topNode"];

/**
 * The address of a link or an image: the URL behind its "](". The words may
 * hold a URL of their own, as "18.28.14@2x.png" in a screenshot's name reads
 * as mail, and that one is no address.
 */
function addressOf(node: SyntaxNode): SyntaxNode | null {
  const close = node.getChildren("LinkMark")[1];
  if (!close) return null;
  return node.getChildren("URL").find((url) => url.from >= close.to) ?? null;
}

function addressEnd(state: EditorState, name: string, p: { from: number; to: number }): number {
  const start = name === "Link" ? p.from - 1 : p.from;
  for (let n: SyntaxNode | null = syntaxTree(state).resolveInner(p.from, 1); n; n = n.parent) {
    if (n.name !== name || n.from !== start) continue;
    return addressOf(n)?.to ?? n.to;
  }
  return p.to;
}

class ImageWidget extends WidgetType {
  constructor(
    readonly src: string,
    readonly alt: string,
    readonly width: number | null,
    readonly sizes: boolean,
  ) {
    super();
  }
  eq(other: ImageWidget) {
    return (
      other.src === this.src &&
      other.alt === this.alt &&
      other.width === this.width &&
      other.sizes === this.sizes
    );
  }
  toDOM(view: EditorView) {
    const img = document.createElement("img");
    img.src = this.src;
    /* A plain press is a look at the image: the panel opens the viewer on
       the click, and the caret stays where it was, so the line does not turn
       into its source. The keyboard, or a press past the line's end, still
       reaches the source. */
    img.addEventListener("mousedown", (e) => {
      if (e.button === 0 && !(e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)) e.preventDefault();
    });
    if (!this.sizes) {
      this.paint(img, img);
      return img;
    }
    const frame = document.createElement("span");
    frame.className = "cm-lp-frame";
    const handle = document.createElement("span");
    handle.className = "cm-lp-handle";
    handle.setAttribute("aria-hidden", "true");
    handle.setAttribute("data-testid", "image-handle");
    frame.append(img, handle);
    this.paint(frame, img);
    sizer(view, frame, img, handle);
    return frame;
  }
  /* A new width on the same image keeps its node, and so the focus a key
     left on it. */
  updateDOM(dom: HTMLElement) {
    const framed = dom.classList.contains("cm-lp-frame");
    if (framed !== this.sizes) return false;
    const img = framed ? dom.querySelector("img") : dom;
    if (!(img instanceof HTMLImageElement) || img.getAttribute("src") !== this.src) return false;
    this.paint(dom, img);
    return true;
  }
  private paint(dom: HTMLElement, img: HTMLImageElement) {
    img.alt = this.alt;
    showWidth(img, this.width);
    if (dom === img) return;
    dom.dataset.width = this.width === null ? "" : String(this.width);
    dom.tabIndex = 0;
    dom.setAttribute("role", "slider");
    dom.setAttribute("aria-label", this.alt ? `Width of ${this.alt}` : "Width of the image");
    dom.setAttribute("aria-valuemin", String(MIN_WIDTH));
    sayWidth(dom, img, this.width);
  }
}

/** Draws an image at a width, or as an unsized image for null. */
function showWidth(img: HTMLImageElement, width: number | null) {
  img.className = width === null ? "cm-lp-image" : "cm-lp-image cm-lp-sized";
  if (width === null) img.removeAttribute("width");
  else img.setAttribute("width", String(width));
}

/**
 * Tells a screen reader the width on screen: the one a key or a drag shows,
 * or else the one the image is drawn at, and its own width as the most.
 */
function sayWidth(frame: HTMLElement, img: HTMLImageElement, width: number | null) {
  const own = img.naturalWidth;
  const drawn = Math.round(img.getBoundingClientRect().width);
  const now = width ?? (drawn || own);
  if (own) frame.setAttribute("aria-valuemax", String(Math.max(own, MIN_WIDTH)));
  if (now) frame.setAttribute("aria-valuenow", String(now));
  else frame.removeAttribute("aria-valuenow");
  frame.setAttribute(
    "aria-valuetext",
    width === null ? (now ? `Its own width, ${now} px` : "Its own width") : `${width} px`,
  );
}

/** How far one arrow moves a width, and one with Shift. */
const STEP = 10;
const BIG_STEP = 50;

/**
 * The corner of an image of the description: a drag or the arrows show a
 * width, and only a release or Enter writes it. Escape, or leaving with the
 * keys, puts the written width back.
 */
function sizer(view: EditorView, frame: HTMLElement, img: HTMLImageElement, handle: HTMLElement) {
  const written = () => (frame.dataset.width ? Number(frame.dataset.width) : null);
  let shown: number | null | undefined;
  /* The image's own width: nothing is sized before it has loaded. */
  const own = () => img.naturalWidth;
  const show = (width: number | null) => {
    shown = width;
    // Past its own width it is drawn at that width until it is written.
    showWidth(img, width ?? own());
    sayWidth(frame, img, width);
  };
  const putBack = () => {
    shown = undefined;
    showWidth(img, written());
    sayWidth(frame, img, written());
  };
  // The widths are known once the image has loaded and been laid out.
  img.addEventListener("load", () =>
    requestAnimationFrame(() => sayWidth(frame, img, shown === undefined ? written() : shown)),
  );
  const write = () => {
    const width = shown;
    putBack();
    if (width === undefined || width === written()) return;
    const refocus = document.activeElement === frame;
    const at = view.posAtDOM(frame);
    const image = pieces(view.state).find((p) => p.kind === "image" && p.from === at);
    if (!image || image.kind !== "image") return;
    const source = view.state.sliceDoc(image.from, image.to);
    const insert = sizedSource(source, image, width);
    view.dispatch({
      changes: { from: image.from, to: image.to, insert },
      annotations: drawnWrite.of(true),
    });
    if (!refocus) return;
    /* The first width turns `![]()` into a tag, which may draw a new node. */
    for (const el of view.contentDOM.querySelectorAll<HTMLElement>(".cm-lp-frame"))
      if (view.posAtDOM(el) === image.from) el.focus({ preventScroll: true });
  };

  handle.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || !own()) return;
    // The press is the corner's: no caret moves, no viewer opens.
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const start = img.getBoundingClientRect().width;
    handle.setPointerCapture(e.pointerId);
    frame.classList.add("cm-lp-sizing");
    const move = (m: PointerEvent) => show(widthFor(start + m.clientX - startX, own()));
    const up = (u: PointerEvent) => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
      handle.removeEventListener("pointercancel", up);
      frame.classList.remove("cm-lp-sizing");
      if (u.type === "pointercancel") putBack();
      else write();
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
    handle.addEventListener("pointercancel", up);
  });
  // The drag is the pointer's; the mouse events it raises are nobody's.
  handle.addEventListener("mousedown", (e) => {
    e.preventDefault();
    e.stopPropagation();
  });
  handle.addEventListener("click", (e) => e.stopPropagation());

  frame.addEventListener("keydown", (e) => {
    if (e.target !== frame || e.metaKey || e.ctrlKey || e.altKey) return;
    const sign = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key];
    if (sign !== undefined) {
      if (!own()) return;
      e.preventDefault();
      e.stopPropagation();
      const from = shown !== undefined ? (shown ?? own()) : img.getBoundingClientRect().width;
      show(widthFor(Math.round(from) + sign * (e.shiftKey ? BIG_STEP : STEP), own()));
    } else if (e.key === "Enter") {
      e.preventDefault();
      e.stopPropagation();
      write();
    } else if (e.key === "Escape" && shown !== undefined) {
      // Escape puts this width back; the box's own Escape is for the next one.
      e.preventDefault();
      e.stopPropagation();
      putBack();
    }
  });
  frame.addEventListener("blur", () => {
    if (shown !== undefined) putBack();
  });
}

class VideoWidget extends WidgetType {
  constructor(
    readonly src: string,
    readonly name: string,
  ) {
    super();
  }
  eq(other: VideoWidget) {
    return other.src === this.src && other.name === this.name;
  }
  toDOM() {
    const video = document.createElement("video");
    video.controls = true;
    video.preload = "metadata";
    video.src = this.src;
    video.title = this.name;
    video.className = "cm-lp-video";
    /* The player sits in a box of its own, so the words that replace it when
       it cannot play stay inside what the editor drew. */
    const box = document.createElement("span");
    box.className = "cm-lp-player";
    box.append(video);
    watchVideo(video);
    return box;
  }
}

class DownloadWidget extends WidgetType {
  constructor(
    readonly src: string,
    readonly words: string,
  ) {
    super();
  }
  eq(other: DownloadWidget) {
    return other.src === this.src && other.words === this.words;
  }
  toDOM() {
    // Words that read as the link. A click opens the file, in `follow`.
    const span = document.createElement("span");
    span.textContent = this.words;
    span.className = "cm-lp-link";
    span.setAttribute("data-lp-open", "");
    span.title = this.src;
    return span;
  }
  ignoreEvent() {
    return false;
  }
}

class RemovedWidget extends WidgetType {
  constructor(readonly words: string) {
    super();
  }
  eq(other: RemovedWidget) {
    return other.words === this.words;
  }
  toDOM() {
    // Plain words: there is nothing left to open.
    const span = document.createElement("span");
    span.textContent = this.words;
    span.className = "cm-lp-removed";
    span.setAttribute("data-file-removed", "");
    return span;
  }
}

class MentionWidget extends WidgetType {
  constructor(
    readonly chip: MentionChip,
    readonly draw: ((chip: MentionChip) => HTMLElement) | undefined,
  ) {
    super();
  }
  eq(other: MentionWidget) {
    const a = this.chip;
    const b = other.chip;
    return (
      a.id === b.id &&
      a.tone === b.tone &&
      a.written === b.written &&
      a.color === b.color &&
      a.emoji === b.emoji
    );
  }
  toDOM() {
    if (this.draw) return this.draw(this.chip);
    const span = document.createElement("span");
    span.textContent = this.chip.written;
    return span;
  }
}

class KeyWidget extends WidgetType {
  constructor(
    readonly key: string,
    readonly written: string,
    readonly facts: KeyFacts,
    readonly draw: PreviewContext["drawKey"],
  ) {
    super();
  }
  eq(other: KeyWidget) {
    const a = this.facts;
    const b = other.facts;
    return (
      other.key === this.key &&
      other.written === this.written &&
      a.title === b.title &&
      a.state === b.state &&
      a.accent === b.accent
    );
  }
  toDOM() {
    const el = this.draw?.(this.key, this.written, this.facts) ?? document.createElement("span");
    if (!this.draw) el.textContent = this.written;
    // A press opens the task and a rest brings the bubble, as on a link.
    el.setAttribute("data-lp-open", "");
    return el;
  }
  ignoreEvent() {
    return false;
  }
}

class TaskWidget extends WidgetType {
  constructor(
    readonly at: number,
    readonly done: boolean,
  ) {
    super();
  }
  eq(other: TaskWidget) {
    return other.at === this.at && other.done === this.done;
  }
  toDOM(view: EditorView) {
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = this.done;
    box.className = "cm-lp-task";
    box.setAttribute("aria-label", this.done ? "Done" : "Not done");
    /* A tick is a write to the words: "[ ]" becomes "[x]". The press keeps the
       caret where it was, so the line does not open under the finger. */
    box.addEventListener("mousedown", (e) => e.preventDefault());
    box.addEventListener("click", (e) => {
      e.preventDefault();
      view.dispatch({
        changes: { from: this.at + 1, to: this.at + 2, insert: this.done ? " " : "x" },
      });
    });
    return box;
  }
  ignoreEvent() {
    return true;
  }
}

function decoration(p: Piece): { from: number; to: number; deco: Decoration } {
  switch (p.kind) {
    case "line":
      return { from: p.at, to: p.at, deco: Decoration.line({ class: `cm-lp-${p.style}` }) };
    case "hide":
      return { from: p.from, to: p.to, deco: Decoration.replace({}) };
    case "style":
      return { from: p.from, to: p.to, deco: Decoration.mark({ class: `cm-lp-${p.style}` }) };
    case "key":
      return {
        from: p.from,
        to: p.to,
        deco: Decoration.mark({
          class: "cm-lp-link",
          attributes: { "data-task-key": p.key, title: p.href },
        }),
      };
    case "open":
      return {
        from: p.from,
        to: p.to,
        deco: Decoration.mark({ attributes: { "data-lp-open": "" } }),
      };
    case "image":
      return {
        ...p,
        deco: Decoration.replace({
          widget: new ImageWidget(p.src, p.alt, p.width ?? null, !!sizing),
        }),
      };
    case "video":
      return { ...p, deco: Decoration.replace({ widget: new VideoWidget(p.src, p.name) }) };
    case "download":
      return { ...p, deco: Decoration.replace({ widget: new DownloadWidget(p.src, p.words) }) };
    case "removed":
      return { ...p, deco: Decoration.replace({ widget: new RemovedWidget(p.words) }) };
    case "task":
      return { ...p, deco: Decoration.replace({ widget: new TaskWidget(p.from, p.done) }) };
    case "mention":
      return { ...p, deco: Decoration.replace({ widget: new MentionWidget(p.chip, drawing) }) };
    case "chip":
      return {
        ...p,
        deco: Decoration.replace({ widget: new KeyWidget(p.key, p.written, p.facts, drawingKey) }),
      };
  }
}

/* The page's drawing of a chip, and whether an image sizes, read while one
   pass decorates. */
let drawing: ((chip: MentionChip) => HTMLElement) | undefined;
let drawingKey: PreviewContext["drawKey"];
let sizing: boolean | undefined;

function decorate(state: EditorState): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  drawing = state.facet(previewContext).drawMention;
  drawingKey = state.facet(previewContext).drawKey;
  sizing = state.facet(previewContext).sizes;
  const all = pieces(state).map(decoration);
  /* The builder wants them in order, and a line before a mark at one place. */
  all.sort((a, b) => a.from - b.from || a.deco.startSide - b.deco.startSide || a.to - b.to);
  for (const { from, to, deco } of all) builder.add(from, to, deco);
  return builder.finish();
}

const preview = StateField.define<DecorationSet>({
  create: decorate,
  update: (deco, tr) =>
    tr.docChanged ||
    tr.selection ||
    tr.effects.some((e) => e.is(focusIs)) ||
    tr.startState.facet(previewContext) !== tr.state.facet(previewContext)
      ? decorate(tr.state)
      : deco,
  provide: (field) => [
    EditorView.decorations.from(field),
    /* A chip is one character to the caret: the arrows step over it whole. */
    EditorView.atomicRanges.of((view) => chipsOf(view.state.field(field))),
  ],
});

/* Only the chips of the decorations: a hidden mark stays reachable on the
   caret's line, where it is shown. */
const chipCache = new WeakMap<DecorationSet, RangeSet<Decoration>>();
function chipsOf(deco: DecorationSet): RangeSet<Decoration> {
  let chips = chipCache.get(deco);
  if (!chips) {
    const builder = new RangeSetBuilder<Decoration>();
    deco.between(0, Number.MAX_SAFE_INTEGER, (from, to, d) => {
      if (d.spec.widget instanceof MentionWidget) builder.add(from, to, d);
    });
    chips = builder.finish();
    chipCache.set(deco, chips);
  }
  return chips;
}

/** The chip the caret stands beside, on the side a key would delete. */
function chipBeside(view: EditorView, forward: boolean): { from: number; to: number } | null {
  const range = view.state.selection.main;
  if (!range.empty) return null;
  let found: { from: number; to: number } | null = null;
  chipsOf(view.state.field(preview)).between(range.head, range.head, (from, to) => {
    if (forward ? from === range.head : to === range.head) found = { from, to };
  });
  return found;
}

/* The first Backspace or Delete beside a chip marks it, so nobody takes a
   name apart a letter at a time; the next one, on the marked chip, takes the
   whole `@Name` away as any selection goes. */
function markChip(forward: boolean) {
  return (view: EditorView) => {
    const chip = chipBeside(view, forward);
    if (!chip) return false;
    view.dispatch({ selection: { anchor: chip.from, head: chip.to } });
    return true;
  };
}
/* Ahead of the box's own keymap, whose Backspace would take the chip at once. */
const chipKeys = Prec.high(
  keymap.of([
    { key: "Backspace", run: markChip(false) },
    { key: "Delete", run: markChip(true) },
  ]),
);

const markdown = new Language(defineLanguageFacet(), markdownParser, [], "markdown");

/** How long a second press may take to make a double click, which selects. */
export const DOUBLE_CLICK_MS = 300;
/** How far a press may wander before it is a drag that selects. */
const DRAG_PX = 4;

/** Only an address that leaves nothing behind: never a script. */
function openOutside(href: string) {
  let url: URL;
  try {
    url = new URL(href, window.location.href);
  } catch {
    return;
  }
  if (!["http:", "https:", "mailto:"].includes(url.protocol)) return;
  // A new tab, because the box may hold words nobody has saved yet.
  window.open(url.href, "_blank", "noopener,noreferrer");
}

/** Opens what a drawn link names: a task in the panel, or an address outside. */
export function openTarget(view: EditorView, target: Target) {
  if ("key" in target) {
    /* Another task takes this panel, so the box first lets go and saves
       what it owes on its own task; the press kept the focus. The task
       opens on the next turn, once the closed box is drawn: in the same
       render the old box stayed on the new task's panel. */
    const { openKey } = view.state.facet(previewContext);
    if (view.hasFocus) view.contentDOM.blur();
    setTimeout(() => openKey(target.key));
  } else openOutside(target.href);
}

/* The open a press is waiting on, until a second press makes it a double click. */
const pending = new WeakMap<EditorView, ReturnType<typeof setTimeout>>();

/**
 * A plain press on a drawn link opens it, as on the page, and keeps the caret
 * where it was, so the line does not turn into its source under the finger.
 * The press is held back from CodeMirror, so a drag that starts on a link
 * selects here, and a double click selects the word here, and neither opens.
 */
function press(e: MouseEvent, view: EditorView): boolean {
  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return false;
  const waiting = pending.get(view);
  if (e.detail > 1) {
    if (waiting === undefined) return false;
    clearTimeout(waiting);
    pending.delete(view);
    const at = view.posAtCoords({ x: e.clientX, y: e.clientY });
    if (at === null) return false;
    e.preventDefault();
    const word = view.state.wordAt(at);
    view.focus();
    view.dispatch({ selection: word ? { anchor: word.from, head: word.to } : { anchor: at } });
    return true;
  }
  const el = (e.target as Element | null)?.closest?.("[data-lp-open]");
  if (!el || !view.contentDOM.contains(el)) return false;
  const target = openAt(view.state, view.posAtDOM(el));
  if (!target) return false;
  e.preventDefault();
  if (waiting !== undefined) clearTimeout(waiting);
  pending.delete(view);
  const anchor = view.posAtCoords({ x: e.clientX, y: e.clientY }) ?? view.posAtDOM(el);
  let dragging = false;
  const move = (m: MouseEvent) => {
    if (!dragging) {
      if (Math.hypot(m.clientX - e.clientX, m.clientY - e.clientY) < DRAG_PX) return;
      dragging = true;
      view.focus();
    }
    const head = view.posAtCoords({ x: m.clientX, y: m.clientY }, false);
    view.dispatch({ selection: { anchor, head } });
  };
  const up = () => {
    window.removeEventListener("mousemove", move);
    window.removeEventListener("mouseup", up);
    if (dragging) return;
    pending.set(
      view,
      setTimeout(() => {
        pending.delete(view);
        openTarget(view, target);
      }, DOUBLE_CLICK_MS),
    );
  };
  window.addEventListener("mousemove", move);
  window.addEventListener("mouseup", up);
  return true;
}

const follow = EditorView.domEventHandlers({ mousedown: press });

/** The language and the preview, which is all a box needs to read as rendered. */
export function livePreview(): Extension {
  return [
    new LanguageSupport(markdown),
    inBox,
    EditorView.focusChangeEffect.of((_, focusing) => focusIs.of(focusing)),
    preview,
    chipKeys,
    follow,
  ];
}

/**
 * One line of plain words, as the panel title is: no Markdown, the chips
 * only, and a line break typed or pasted becomes a space, because the title
 * is stored as one line.
 */
export function liveLine(): Extension {
  return [
    inBox,
    EditorView.focusChangeEffect.of((_, focusing) => focusIs.of(focusing)),
    preview,
    chipKeys,
    EditorState.transactionFilter.of((tr) => {
      if (!tr.docChanged || tr.newDoc.lines === 1) return tr;
      const changes: Array<{ from: number; to: number; insert: string }> = [];
      tr.changes.iterChanges((from, to, _f, _t, inserted) =>
        changes.push({ from, to, insert: inserted.toString().replace(/\n/g, " ") }),
      );
      // A space for each break keeps every length, so the caret lands where it would.
      return { changes, selection: tr.selection, scrollIntoView: tr.scrollIntoView };
    }),
  ];
}
