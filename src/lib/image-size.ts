/**
 * A sized image, as the description writes it. Markdown has no syntax for a
 * size, so a sized image is the HTML GitHub and marked both read:
 * `<img src="/api/attachments/{id}" alt="…" width="N">` (the owner's decision
 * of 2026-12-08). This reads and writes only that tag; the rest stays
 * Markdown, and an agent reads it as plain text.
 *
 * The live box imports it, and nothing on the board page does, so the
 * editor's chunk still shares no module with the page.
 */

/** The narrowest a person can make an image, in CSS pixels. */
export const MIN_WIDTH = 80;

export type ImageTag = {
  /** Where the tag starts in the text it was found in. */
  index: number;
  written: string;
  src: string;
  alt: string;
  width: number | null;
};

const NAME = String.raw`[^\s"'=<>\x60/]+`;
const VALUE = String.raw`"[^"]*"|'[^']*'|[^\s"'=<>\x60]+`;
const TAG = new RegExp(String.raw`<img(?:\s+${NAME}(?:\s*=\s*(?:${VALUE}))?)*\s*/?>`, "gi");
const ATTR = new RegExp(String.raw`(${NAME})(?:\s*=\s*(${VALUE}))?`, "g");

const unquote = (v: string | undefined) => (v ?? "").replace(/^(["'])([\s\S]*)\1$/, "$2");

const ENTITIES: Record<string, string> = { amp: "&", quot: '"', lt: "<", gt: ">", "#39": "'" };
const decode = (v: string) => v.replace(/&(amp|quot|lt|gt|#39);/g, (_, e: string) => ENTITIES[e]);
const attr = (v: string) => v.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

/** Each attribute of a tag, with where its text sits inside the tag. */
function attributes(tag: string): Array<{ name: string; value: string; at: number; end: number }> {
  const out: Array<{ name: string; value: string; at: number; end: number }> = [];
  const inner = /^<img/i.exec(tag)![0].length;
  ATTR.lastIndex = inner;
  for (let m = ATTR.exec(tag); m; m = ATTR.exec(tag)) {
    out.push({
      name: m[1].toLowerCase(),
      value: decode(unquote(m[2])),
      at: m.index,
      end: ATTR.lastIndex,
    });
  }
  return out;
}

/** A width as a size: whole CSS pixels, or none for anything else. */
function widthOf(value: string | undefined): number | null {
  if (value === undefined || !/^\s*\d+\s*$/.test(value)) return null;
  const n = Number(value);
  return n > 0 ? n : null;
}

/** Every `<img>` in a stretch of raw HTML that names a source. */
export function imageTagsIn(text: string): ImageTag[] {
  const out: ImageTag[] = [];
  for (const m of text.matchAll(TAG)) {
    const attrs = attributes(m[0]);
    const get = (name: string) => attrs.find((a) => a.name === name)?.value;
    const src = get("src");
    if (!src) continue;
    out.push({
      index: m.index,
      written: m[0],
      src,
      alt: get("alt") ?? "",
      width: widthOf(get("width")),
    });
  }
  return out;
}

/**
 * The source an image becomes at a width, or at its own width for null.
 * `![alt](src)` turns into the tag the first time; a tag changes only its
 * width, and stays a tag when the width goes.
 */
export function sizedSource(
  written: string,
  image: { src: string; alt: string },
  width: number | null,
): string {
  const size = width === null ? "" : ` width="${width}"`;
  if (!/^<img/i.test(written)) {
    // marked takes the backslash off an escaped character of the words.
    const alt = image.alt.replace(/\\([!-/:-@[-`{-~])/g, "$1");
    return `<img src="${attr(image.src)}" alt="${attr(alt)}"${size}>`;
  }
  const had = attributes(written).find((a) => a.name === "width");
  if (had) {
    // The space in front goes with it, so nothing is left behind.
    let at = had.at;
    while (at > 0 && /\s/.test(written[at - 1])) at--;
    return written.slice(0, at) + size + written.slice(had.end);
  }
  const close = /\s*\/?>$/.exec(written)!;
  return written.slice(0, close.index) + size + written.slice(close.index);
}

/**
 * The width a drag or a key asks for, kept to what a person may write: never
 * under the floor, and null, the image's own width, once it goes past it.
 */
export function widthFor(asked: number, own: number): number | null {
  if (asked > own) return null;
  return Math.max(Math.min(MIN_WIDTH, own), Math.round(asked));
}
