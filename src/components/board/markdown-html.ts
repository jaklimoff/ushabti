import DOMPurify from "dompurify";
import { renderMarkdown, type MentionsIn } from "@/lib/markdown-render";
import type { TaskLinks } from "@/lib/task-keys";
import { allowedVideoSrc, attachmentIdOf, type FileFacts } from "@/lib/uploads";

/*
 * The one place markdown becomes HTML, and it is a module of its own because
 * marked and DOMPurify are heavy: `Markdown` loads it once it has mounted, so
 * no page carries them in its first load. The render and the sanitiser load
 * together, so nothing can draw the one without the other.
 */

/*
 * A `<video>` passes on purpose, and only for a file of this board: anywhere
 * else a description could make every reader's browser fetch a stranger's
 * address. `<source>` and `<track>` would name an address the check never
 * reads, and `poster` is one more, so none of them pass. Nor does `<audio>`,
 * which nothing on the board writes. Text an agent copied in from anywhere
 * must stay text, so nothing that restyles the page (`<style>`, a `style`
 * attribute) or draws a form over it passes either; a GFM task box is drawn
 * as a span in `renderMarkdown` for that reason.
 *
 * An image is held to the same rule, because loading one tells its server
 * who opened the task and from where. One that is not a file of this board
 * is drawn as a link to its address, so the address is not lost, and
 * `srcset` and `background` name addresses the check never reads, so they
 * do not pass at all.
 *
 * A `data-*` attribute somebody wrote never reaches the page: one could fake
 * a task link that opens a stranger's page, or a chip that names a member.
 * The renderer marks its own with a secret made for this one render, as the
 * first attribute of the tag, and only those keep them. The first is read
 * before DOMPurify drops anything: an attribute it drops ahead of the mark
 * still says the tag was opened by the text, which swallowed one of ours. The hooks go on once, the first time a browser
 * sanitises.
 */
let hooked = false;
let mark = "";
let ours = new WeakSet<Node>();

function newMark(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/*
 * An image of another site, as a link to it. One already inside a link
 * becomes its words, since a link in a link would split the outer one when
 * the page parses it. So does one whose address is not a web address:
 * DOMPurify lets `data:` through on an image, `data:text/html` too, and a
 * link must not carry it.
 */
function asLink(img: Element) {
  const src = img.getAttribute("src");
  const alt = img.getAttribute("alt")?.trim();
  const doc = img.ownerDocument;
  if (!src || !isWebAddress(src) || img.parentElement?.closest("a")) {
    img.replaceWith(doc.createTextNode(alt || src || ""));
    return;
  }
  const a = doc.createElement("a");
  a.setAttribute("href", src);
  a.textContent = alt || src;
  img.replaceWith(a);
}

/* A relative address stays one of this site, so it resolves against a web base. */
function isWebAddress(src: string): boolean {
  try {
    const { protocol } = new URL(src, "https://base.invalid/");
    return protocol === "https:" || protocol === "http:";
  } catch {
    return false;
  }
}

function sanitise(html: string, own: string): string {
  if (!hooked) {
    DOMPurify.addHook("uponSanitizeElement", (node, data) => {
      if (data.tagName !== "video") return;
      const el = node as Element;
      if (!allowedVideoSrc(el.getAttribute("src"))) el.parentNode?.removeChild(el);
      else el.removeAttribute("poster");
    });
    DOMPurify.addHook("beforeSanitizeAttributes", (node) => {
      const first = (node as Element).attributes?.[0];
      if (mark && first?.name === "data-own" && first.value === mark) ours.add(node);
    });
    DOMPurify.addHook("afterSanitizeAttributes", (node) => {
      const el = node as Element;
      const kept = ours.has(node);
      for (const { name } of Array.from(el.attributes ?? [])) {
        if (name.startsWith("data-") && (name === "data-own" || !kept)) el.removeAttribute(name);
      }
      if (el.tagName === "IMG" && attachmentIdOf(el.getAttribute("src") ?? "") === null) asLink(el);
    });
    hooked = true;
  }
  mark = own;
  try {
    return DOMPurify.sanitize(html, {
      USE_PROFILES: { html: true },
      ADD_TAGS: ["video"],
      ADD_ATTR: ["controls", "preload"],
      FORBID_TAGS: [
        "source",
        "track",
        "audio",
        "style",
        "form",
        "input",
        "button",
        "textarea",
        "select",
        "option",
      ],
      FORBID_ATTR: ["poster", "style", "srcset", "background"],
    });
  } finally {
    mark = "";
    ours = new WeakSet();
  }
}

/** The markdown as sanitised HTML. It needs a real DOM. */
export function markdownHtml(
  text: string,
  links: TaskLinks | null,
  files: Iterable<FileFacts> | null,
  mentions: MentionsIn | null = null,
): string {
  const own = newMark();
  return sanitise(renderMarkdown(text, links, files, mentions, own), own);
}
