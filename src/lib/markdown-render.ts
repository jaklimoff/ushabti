/**
 * The markdown as HTML, with the keys of known tasks drawn as links and the
 * task's own files drawn by their mime.
 *
 * It lives apart from `task-keys.ts` because marked is heavy: the live box
 * and the board read the keys, and only a mounted Markdown loads this, through
 * `markdown-html.ts`, which also holds the sanitiser.
 */

import { Marked, type Token, type Tokens } from "marked";
import { attachmentIdOf, fileHtml, type FileFacts } from "./uploads";
import { keyLinksIn, type TaskLinks } from "./task-keys";

/** A key that names a task, as the markdown carries it until it is drawn. */
type TaskKeyToken = { type: "taskKey"; raw: string; text: string; key: string; href: string };

const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * A GFM task box, drawn as a span because the sanitiser lets no `<input>`
 * through: a form control in a description is the first half of a fake form
 * drawn over the app.
 */
export function taskBox({ checked }: { checked: boolean }): string {
  return `<span data-task-box role="checkbox" aria-checked="${checked ? "true" : "false"}" aria-disabled="true"></span> `;
}

const markdown = new Marked(
  { gfm: true, breaks: true },
  {
    extensions: [
      {
        name: "taskKey",
        renderer(token) {
          const { text, key, href } = token as unknown as TaskKeyToken;
          return `<a href="${escapeHtml(href)}" data-task-key="${escapeHtml(key)}">${escapeHtml(text)}</a>`;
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
 */
export function renderMarkdown(
  text: string,
  links?: TaskLinks | null,
  files?: Iterable<FileFacts> | null,
): string {
  const tokens = markdown.lexer(text ?? "");
  if (links) {
    const known = new Map<string, string>();
    for (const key of links.keys) known.set(key.toUpperCase(), key);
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
        const pieces = split(plain.text, !!plain.escaped, links, known);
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
    if (token.type !== "image") return;
    const id = attachmentIdOf((token as Tokens.Image).href);
    const file = id ? byId.get(id.toLowerCase()) : undefined;
    const html = file ? fileHtml(file) : null;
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

function split(
  text: string,
  escaped: boolean,
  links: TaskLinks,
  known: Map<string, string>,
): Array<Tokens.Text | TaskKeyToken> | null {
  const pieces: Array<Tokens.Text | TaskKeyToken> = [];
  let from = 0;
  for (const { index, written, key, href } of keyLinksIn(text, links, known)) {
    if (index > from) pieces.push(plainText(text.slice(from, index), escaped));
    pieces.push({ type: "taskKey", raw: written, text: written, key, href });
    from = index + written.length;
  }
  if (pieces.length === 0) return null;
  if (from < text.length) pieces.push(plainText(text.slice(from), escaped));
  return pieces;
}

const plainText = (text: string, escaped: boolean): Tokens.Text => ({
  type: "text",
  raw: text,
  text,
  escaped,
});
