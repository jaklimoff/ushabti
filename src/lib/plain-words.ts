/**
 * Markdown with its marks taken off, for a place that draws words and no
 * Markdown: an Inbox excerpt, and a question an agent asked on a run strip.
 *
 * A module of its own, so the board reads a question's words without loading
 * the Inbox.
 */

const SPACE = /\s/;

/**
 * `**words**` and `__words__` with the marks taken off, as
 * `/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g` would, in one pass. That pattern looked
 * for a closer from every opener, so a comment of unclosed `**` took
 * quadratic time on the server that draws the Inbox. A mark with no closer
 * after one opener has none after any later one, so it is not looked for
 * again.
 */
export function unbold(text: string): string {
  const dead = { "**": false, __: false };
  let out = "";
  let from = 0;
  let i = 0;
  while (i < text.length - 1) {
    const pair = text.slice(i, i + 2);
    const mark = pair === "**" || pair === "__" ? pair : null;
    if (!mark || dead[mark] || i + 2 >= text.length || SPACE.test(text[i + 2])) {
      i++;
      continue;
    }
    let j = text.indexOf(mark, i + 3);
    while (j !== -1 && SPACE.test(text[j - 1])) j = text.indexOf(mark, j + 1);
    if (j === -1) {
      dead[mark] = true;
      continue;
    }
    out += text.slice(from, i) + text.slice(i + 2, j);
    from = j + 2;
    i = from;
  }
  return out + text.slice(from);
}

/** The marks off, the lines kept. `numbers` keeps the "1." of a numbered list. */
function unmark(markdown: string, numbers: boolean): string {
  const lines = markdown
    /* Images and links keep their words. No part of a mark may hold its
         own opener, so an opener that never closes is given up at the next
         one instead of at the end of the text. A URL may hold one level
         of parens, as a Wikipedia link does. */
    .replace(/!\[([^[\]]*)\]\([^()]*(?:\([^()]*\)[^()]*)*\)/g, "$1")
    .replace(/\[([^[\]]+)\]\([^()]*(?:\([^()]*\)[^()]*)*\)/g, "$1")
    .replace(/<\/?[a-zA-Z][^<>]*>/g, "")
    /* What opens a line: a heading, a quote, a list item, a task box, a rule. */
    .replace(/^[ \t]*(#{1,6}[ \t]+|>[ \t]?)+/gm, "")
    .replace(
      numbers
        ? /^[ \t]*(?:[-*+][ \t]+|(\d+[.)][ \t]+))(\[[ xX]\][ \t]+)?/gm
        : /^[ \t]*([-*+]|\d+[.)])[ \t]+(\[[ xX]\][ \t]+)?/gm,
      numbers ? "$1" : "",
    )
    .replace(/^[ \t]*([-*_][ \t]*){3,}$/gm, "");
  /* Emphasis, strike and code around words. */
  return unbold(lines)
    .replace(/(^|[^\w*])\*(?=\S)([^*\n]*?\S)\*(?!\w)/g, "$1$2")
    .replace(/(^|[^\w])_(?=\S)([^_\n]*?\S)_(?!\w)/g, "$1$2")
    .replace(/~~?(?=\S)([^~\n]*?\S)~~?/g, "$1")
    .replace(/`+([^`\n]*)`+/g, "$1");
}

/** Markdown with its marks taken off, on one line. The Inbox's excerpt. */
export function plainOf(markdown: string): string {
  return unmark(markdown, false).replace(/\s+/g, " ").trim();
}

/**
 * A question as plain words, a line for each line that holds any. The number
 * of a numbered list stays, because an answer may name one.
 */
export function plainQuestion(markdown: string): string {
  let words = unmark(markdown.replace(/\r/g, ""), true);
  /* A run's step is cut at 200 characters, which can cut a mark from its
     closer, so a cut step drops the marks left open. */
  if (words.trimEnd().endsWith("…")) words = words.replace(/\*\*|__|~~|`+/g, "");
  return words
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join("\n");
}
