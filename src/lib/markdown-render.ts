/**
 * The markdown as HTML, with the keys of known tasks drawn as links and the
 * task's own files drawn by their mime.
 *
 * It lives apart from `task-keys.ts` because marked is heavy: the live box
 * and the board read the keys, and only a mounted Markdown loads this, through
 * `markdown-html.ts`, which also holds the sanitiser.
 */

import { Marked, type Token, type Tokens } from "marked";
import { attachmentIdOf, fileHtml, lookOf, type FileFacts } from "./uploads";
import { imageTagsIn } from "./image-size";
import { keyLinksIn, type TaskLinks } from "./task-keys";
import { faceOf, LEFT_TIP, type MentionChip } from "./mention-chips";
import { keyChipHtml, type KeyFacts } from "./key-chips";

/** A key that names a task, as the markdown carries it until it is drawn. */
type TaskKeyToken = {
  type: "taskKey";
  raw: string;
  text: string;
  key: string;
  href: string;
  facts?: KeyFacts;
};

/** A member the text names, as the markdown carries it until it is drawn. */
type MentionToken = { type: "mention"; raw: string; text: string; chip: MentionChip };

/** Who a text names, asked of the page: `mentionChips()` with its people. */
export type MentionsIn = (text: string) => MentionChip[];

const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * A GFM task box, drawn as a span because the sanitiser lets no `<input>`
 * through: a form control in a description is the first half of a fake form
 * drawn over the app.
 */
export function taskBox({ checked }: { checked: boolean }): string {
  return `<span${mine()} data-task-box role="checkbox" aria-checked="${checked ? "true" : "false"}" aria-disabled="true"></span> `;
}

/*
 * The sanitiser drops every `data-*` attribute somebody wrote, because one
 * can fake a task link or a mention chip. It keeps the renderer's own by this
 * mark: a secret the caller makes for one render, which no text can guess,
 * and which the sanitiser takes off again. A render is synchronous, so the
 * mark of one cannot reach another.
 *
 * The mark is always the first attribute, and the sanitiser keeps it only
 * there. A tag left open in text that marked passes raw, inside a `<kbd>` or
 * across a block, can swallow a tag drawn after it, and the swallowed tag's
 * attributes then join the open one. The open tag's own attributes come
 * first, so the mark is never first on a tag somebody wrote.
 */
let own = "";
const mine = () => (own ? ` data-own="${own}"` : "");

const markdown = new Marked(
  { gfm: true, breaks: true },
  {
    extensions: [
      {
        name: "taskKey",
        renderer(token) {
          const { text, key, href, facts } = token as unknown as TaskKeyToken;
          // A key the board can say more about reads as a chip with its title.
          if (facts) return keyChipHtml({ key, written: text, href }, facts, mine());
          return `<a${mine()} href="${escapeHtml(href)}" data-task-key="${escapeHtml(key)}">${escapeHtml(text)}</a>`;
        },
      },
      {
        name: "mention",
        /* The face's colours cannot pass the sanitiser, which lets no style
           through, so `Markdown` paints them on the drawn chip. */
        renderer(token) {
          const { chip } = token as unknown as MentionToken;
          const tip = chip.tone === "former" ? LEFT_TIP : chip.name;
          return (
            `<span${mine()} data-mention="${escapeHtml(chip.id)}" data-tone="${chip.tone}"` +
            ` data-written="${escapeHtml(chip.written)}" title="${escapeHtml(tip)}">` +
            `<span${mine()} data-mention-face="" aria-hidden="true">${escapeHtml(faceOf(chip))}</span>` +
            `${escapeHtml(chip.name)}</span>`
          );
        },
      },
    ],
    renderer: { checkbox: taskBox },
  },
);

/* A raw `<a>`, `<code>` or `<pre>` typed into the markdown is html to marked,
   and the words inside it are plain text tokens between two tags. */
const OPENS = /^<(a|code|pre)(?=[\s>/])/i;
const CLOSES = /^<\/(a|code|pre)\s*>/i;

/**
 * The markdown as HTML, with every key of a known task drawn as a link.
 *
 * The HTML is not safe yet: the caller sanitises it, as it does all markdown.
 * A key inside inline code, a code block or a link stays as it was written,
 * because a link inside a link is two answers to one click, and code is
 * quoted words.
 *
 * `files` is the task's own file list. A file the markdown names is drawn by
 * its mime from there, never by its address; see `uploads.ts`.
 *
 * `mark` is the secret the sanitiser keeps the renderer's own `data-*`
 * attributes by; with none, they carry no mark.
 */
export function renderMarkdown(
  text: string,
  links?: TaskLinks | null,
  files?: Iterable<FileFacts> | null,
  mentions?: MentionsIn | null,
  mark = "",
): string {
  own = mark;
  try {
    return render(text, links, files, mentions);
  } finally {
    own = "";
  }
}

function render(
  text: string,
  links?: TaskLinks | null,
  files?: Iterable<FileFacts> | null,
  mentions?: MentionsIn | null,
): string {
  const tokens = markdown.lexer(text ?? "");
  if (links || mentions) {
    const known = new Map<string, string>();
    for (const key of links?.keys ?? []) known.set(key.toUpperCase(), key);
    let quoted = 0;

    const link = (list: Token[], blocks = false) => {
      for (let i = 0; i < list.length; i++) {
        const token = list[i];
        if (blocks) quoted = 0;
        if (token.type === "html") {
          // A block of raw html is drawn as it was written, and holds no token.
          if ((token as Tokens.HTML).block) continue;
          const tag = (token as Tokens.HTML).text.trim();
          if (OPENS.test(tag) && !/\/>$/.test(tag)) quoted++;
          else if (CLOSES.test(tag)) quoted = Math.max(0, quoted - 1);
          continue;
        }
        if (["link", "image", "codespan", "code"].includes(token.type)) continue;
        if (token.type === "list") {
          link((token as Tokens.List).items);
          continue;
        }
        if (token.type === "table") {
          const table = token as Tokens.Table;
          for (const cell of table.header) link(cell.tokens);
          for (const row of table.rows) for (const cell of row) link(cell.tokens);
          continue;
        }
        if ("tokens" in token && token.tokens) {
          link(token.tokens);
          continue;
        }
        if (token.type !== "text" || quoted > 0) continue;
        const plain = token as Tokens.Text;
        /* Marked leaves every word after a raw <code> or <pre> unescaped, to
           the end of the text, even past a tag left open. The count above says
           what is quoted; the pieces keep marked's flag, so they are drawn as
           marked would draw them, and the sanitiser still runs on all of it. */
        const pieces = split(plain.text, !!plain.escaped, links ?? null, known, mentions ?? null);
        if (!pieces) continue;
        list.splice(i, 1, ...pieces);
        i += pieces.length - 1;
      }
    };
    /* A raw tag left open ends with its block, as the browser ends it, so it
       cannot quiet the keys of the rest of the text. */
    link(tokens, true);
  }
  /* After the keys: the link a file becomes is raw html, and the pass above
     would read it as a link left open and quiet every key after it. */
  if (files) drawFiles(tokens, files);
  return markdown.parser(tokens);
}

function drawFiles(tokens: Token[], files: Iterable<FileFacts>) {
  const byId = new Map<string, FileFacts>();
  for (const f of files) byId.set(f.id.toLowerCase(), f);
  markdown.walkTokens(tokens, (token) => {
    if (token.type === "html") {
      quietRemovedTags(token as Tokens.HTML, byId);
      return;
    }
    if (token.type !== "image") return;
    const id = attachmentIdOf((token as Tokens.Image).href);
    const file = id ? byId.get(id.toLowerCase()) : undefined;
    const html = file ? fileHtml(file, mine()) : null;
    if (html === null) return;
    const drawn: Tokens.HTML = {
      type: "html",
      raw: token.raw,
      text: html,
      pre: false,
      block: false,
    };
    for (const key of Object.keys(token)) delete (token as unknown as Record<string, unknown>)[key];
    Object.assign(token, drawn);
  });
}

/* A sized image is an `<img>` written as html. One whose file the board
   removed reads as the same quiet line `![]()` does, as the box draws it. */
function quietRemovedTags(token: Tokens.HTML, byId: Map<string, FileFacts>) {
  let text = token.text;
  for (const tag of imageTagsIn(token.text).reverse()) {
    const id = attachmentIdOf(tag.src);
    const file = id ? byId.get(id.toLowerCase()) : undefined;
    if (!file || lookOf(file).kind !== "removed") continue;
    text =
      text.slice(0, tag.index) +
      fileHtml(file, mine())! +
      text.slice(tag.index + tag.written.length);
  }
  token.text = text;
}

function split(
  text: string,
  escaped: boolean,
  links: TaskLinks | null,
  known: Map<string, string>,
  mentions: MentionsIn | null,
): Array<Tokens.Text | TaskKeyToken | MentionToken> | null {
  /* A key and a name never overlap, since a key holds no `@`; both are put
     in the order they stand. */
  const found: Array<TaskKeyToken | MentionToken> = [];
  const at = new Map<object, number>();
  for (const { index, written, key, href, facts } of links ? keyLinksIn(text, links, known) : []) {
    const token: TaskKeyToken = { type: "taskKey", raw: written, text: written, key, href, facts };
    at.set(token, index);
    found.push(token);
  }
  for (const chip of mentions ? mentions(text) : []) {
    const token: MentionToken = { type: "mention", raw: chip.written, text: chip.written, chip };
    at.set(token, chip.index);
    found.push(token);
  }
  if (found.length === 0) return null;
  found.sort((a, b) => at.get(a)! - at.get(b)!);
  const pieces: Array<Tokens.Text | TaskKeyToken | MentionToken> = [];
  let from = 0;
  for (const token of found) {
    const index = at.get(token)!;
    if (index < from) continue;
    if (index > from) pieces.push(plainText(text.slice(from, index), escaped));
    pieces.push(token);
    from = index + token.raw.length;
  }
  if (from < text.length) pieces.push(plainText(text.slice(from), escaped));
  return pieces;
}

const plainText = (text: string, escaped: boolean): Tokens.Text => ({
  type: "text",
  raw: text,
  text,
  escaped,
});
