import DOMPurify from "dompurify";
import { renderMarkdown, type MentionsIn } from "@/lib/markdown-render";
import type { TaskLinks } from "@/lib/task-keys";
import { allowedVideoSrc, type FileFacts } from "@/lib/uploads";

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
 * as a span in `renderMarkdown` for that reason. The hook goes on once, the first time a browser
 * sanitises.
 */
let hooked = false;
function sanitise(html: string): string {
  if (!hooked) {
    DOMPurify.addHook("uponSanitizeElement", (node, data) => {
      if (data.tagName !== "video") return;
      const el = node as Element;
      if (!allowedVideoSrc(el.getAttribute("src"))) el.parentNode?.removeChild(el);
      else el.removeAttribute("poster");
    });
    hooked = true;
  }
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
    FORBID_ATTR: ["poster", "style"],
  });
}

/** The markdown as sanitised HTML. It needs a real DOM. */
export function markdownHtml(
  text: string,
  links: TaskLinks | null,
  files: Iterable<FileFacts> | null,
  mentions: MentionsIn | null = null,
): string {
  return sanitise(renderMarkdown(text, links, files, mentions));
}
