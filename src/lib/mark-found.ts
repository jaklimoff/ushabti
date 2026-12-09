import { markWords } from "./search";

/** The attribute a mark of ours carries, so the next pass can take it away. */
const FOUND = "data-found";

/** Text a mark never goes into: what a machine wrote stays as it was written. */
const SKIP = "code, pre, kbd, samp";

/**
 * Marks the words a search matched in drawn HTML, the way the list marks its
 * snippet. It only wraps text in `<mark>`: the sanitised tags stay as they
 * are, and nothing inside code is touched. The marks of an earlier pass come
 * off first, so the same HTML can be marked again for other words.
 */
export function markFound(root: HTMLElement, words: readonly string[], className = ""): void {
  for (const old of root.querySelectorAll(`mark[${FOUND}]`)) {
    old.replaceWith(...old.childNodes);
  }
  root.normalize();
  if (!words.some(Boolean)) return;

  const doc = root.ownerDocument;
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const texts: Text[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.parentElement?.closest(SKIP)) continue;
    texts.push(node as Text);
  }

  for (const text of texts) {
    const pieces = markWords(text.data, words);
    if (!pieces.some((p) => p.matched)) continue;
    const parts = pieces.map((piece) => {
      if (!piece.matched) return doc.createTextNode(piece.text);
      const mark = doc.createElement("mark");
      mark.setAttribute(FOUND, "");
      if (className) mark.className = className;
      mark.textContent = piece.text;
      return mark;
    });
    text.replaceWith(...parts);
  }
}
