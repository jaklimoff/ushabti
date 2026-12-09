// Every link on the built site has to land on a page that exists.
//
// The trap this catches: Starlight prefixes the base path onto sidebar links
// by itself, but NOT onto the hero actions in a page's front matter, and not
// onto a plain markdown link. Those have to carry the base themselves, and a
// checker that only looks at links which already have it will never notice.
// The other trap is a relative link, such as `docs/testing.md` in a page the
// site copies from the repo: it is checked against the page it sits on.
// The part after `#` has to name an `id` on the page it lands on, a link to
// the same page too, so a heading that was renamed fails here and not on a
// reader who followed a deep link.
import { readdir, readFile } from "node:fs/promises";
import { dirname, extname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const dist = join(dirname(fileURLToPath(import.meta.url)), "..", "dist");
const base = (process.env.SITE_BASE ?? "/").replace(/\/$/, "");

async function walk(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await walk(path)));
    else out.push(path);
  }
  return out;
}

const files = await walk(dist);
const asUrl = (file) => "/" + relative(dist, file).split("\\").join("/");
const present = new Set(files.map(asUrl));
for (const file of files) {
  if (file.endsWith("index.html")) present.add(asUrl(file).replace(/index\.html$/, ""));
}

const htmlFiles = files.filter((f) => f.endsWith(".html"));
const html = new Map();
for (const page of htmlFiles) html.set(page, await readFile(page, "utf8"));

// The ids of each page, under every address the page answers to.
const entities = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const unescape = (text) =>
  text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name) => {
    if (name[0] !== "#") return entities[name.toLowerCase()] ?? whole;
    const code =
      name[1] === "x" || name[1] === "X" ? parseInt(name.slice(2), 16) : Number(name.slice(1));
    return String.fromCodePoint(code);
  });
const idsOf = new Map();
for (const page of htmlFiles) {
  const ids = new Set();
  for (const [, , value] of html.get(page).matchAll(/\s(id|name)="([^"]*)"/g))
    ids.add(unescape(value));
  idsOf.set(asUrl(page), ids);
  if (page.endsWith("index.html")) idsOf.set(asUrl(page).replace(/index\.html$/, ""), ids);
}
// A browser scrolls to the top for an empty fragment and for `top`.
const lands = (ids, fragment) => {
  let name = fragment;
  try {
    name = decodeURIComponent(fragment);
  } catch {}
  return !name || name.toLowerCase() === "top" || ids.has(name) || ids.has(fragment);
};

const broken = new Map();
const note = (target, page, why) => {
  const key = `${target}  (${why})`;
  if (!broken.has(key)) broken.set(key, new Set());
  broken.get(key).add(relative(dist, page));
};

// A link that names no scheme is on this site. A relative one resolves against
// the page's own address, as a browser resolves it, so a markdown link copied
// from the repo as it stands is caught too.
const local = /^(?![a-z][a-z0-9+.-]*:|\/\/)/i;
// The address a page is served at: the base, then its folder for an index.
const servedAt = (file) => base + asUrl(file).replace(/index\.html$/, "");

// A code sample shows markup without being markup: its angle brackets are
// escaped and its quotes are not, so `<img src="…">` in a changelog entry
// would read as a link to `…`. Only the text outside `<pre>` and `<code>` is
// looked at for links.
const outsideCode = (text) =>
  text.replace(/<pre[\s>][\s\S]*?<\/pre>/gi, "").replace(/<code[\s>][\s\S]*?<\/code>/gi, "");

for (const page of htmlFiles) {
  for (const [, raw] of outsideCode(html.get(page)).matchAll(/(?:href|src)="([^"]*)"/g)) {
    if (!raw || !local.test(raw)) continue;
    const href = unescape(raw);
    const hash = href.indexOf("#");
    const fragment = hash === -1 ? null : href.slice(hash + 1);
    if (href.startsWith("#")) {
      if (!lands(idsOf.get(asUrl(page)), fragment))
        note(href, page, `no id "${fragment}" on this page`);
      continue;
    }
    const relative = !href.startsWith("/");
    const resolved = relative ? new URL(href, `http://site${servedAt(page)}`).pathname : href;
    const target = resolved.split(/[#?]/)[0];
    if (!target) continue;
    const shown = relative ? `${href} → ${target}` : target;
    if (base && !target.startsWith(base + "/") && target !== base) {
      note(shown, page, "missing the base path");
      continue;
    }
    let path = base ? target.slice(base.length) || "/" : target;
    if (!path.endsWith("/") && !extname(path)) path += "/";
    const found = [decodeURI(path), path].find((p) => present.has(p));
    if (!found) {
      note(shown, page, "no such page");
      continue;
    }
    const ids = idsOf.get(found);
    if (fragment !== null && ids && !lands(ids, fragment)) {
      note(`${shown}#${fragment}`, page, `no id "${fragment}" on ${found}`);
    }
  }
}

if (broken.size) {
  console.error(`\n[links] ${broken.size} broken target(s):\n`);
  for (const [target, pages] of broken) {
    console.error(`  ${target}\n      on ${[...pages].slice(0, 6).join(", ")}`);
  }
  process.exit(1);
}

console.log(`[links] every link and anchor resolves, across ${htmlFiles.length} pages.`);
