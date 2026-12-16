import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { PROPERTY_TYPES, PROPERTY_TYPE_LABEL, VIEW_KINDS, VIEW_KIND_LABEL } from "../types";

const read = (file: string) => readFileSync(path.resolve(process.cwd(), file), "utf8");

/* A type leaves nothing at run time, so its keys come from the source the
   compiler reads. A key added there is a key the docs owe. */
function keysOf(type: string): string[] {
  const source = read("src/lib/types.ts");
  const body = source.match(new RegExp(`export type ${type} = \\{([^}]*)\\};`))?.[1];
  if (!body) throw new Error(`No type ${type} in src/lib/types.ts`);
  return [...body.matchAll(/^\s*(\w+)\??:/gm)].map((m) => m[1]);
}

const named = (doc: string, word: string) =>
  doc.includes(`\`${word}\``) || doc.includes(`"${word}"`);

describe("the agent docs follow the code", () => {
  it("name every field of an archived entry", () => {
    const keys = keysOf("ArchivedTaskDTO");
    expect(keys).toContain("shippedIn");
    const page = "website/src/content/docs/api/board.mdx";
    expect(
      keys.filter((k) => !named(read(page), k)),
      page,
    ).toEqual([]);
  });

  it("name every kind of view", () => {
    const page = "website/src/content/docs/api/properties.mdx";
    expect(
      VIEW_KINDS.filter((k) => !named(read(page), k)),
      page,
    ).toEqual([]);
  });

  /* The guide lives on the site (USH-668). The repo file only points at it,
     so an old link to it still reaches every part, the headers file too. */
  it("keep the repo file a pointer to the site", () => {
    const pointer = read("docs/agents.md");
    expect(pointer.split("\n").length).toBeLessThan(60);
    const links = [...pointer.matchAll(/\]\((https:\/\/ushabti\.dev\/[^)]*)\)/g)].map((m) => m[1]);
    expect(links.length).toBeGreaterThan(10);
    expect(links).toContain("https://ushabti.dev/agents/gateway/#the-headers-file");
    const gateway = read("website/src/content/docs/agents/gateway.mdx");
    expect(gateway).toMatch(/^## The headers file$/m);
    for (const link of links) {
      const file = link.replace("https://ushabti.dev/", "").replace(/#.*$/, "").replace(/\/$/, "");
      const at = path.resolve(process.cwd(), "website/src/content/docs", file || "index");
      const found = [`${at}.mdx`, `${at}.md`, `${at}/index.mdx`].some((f) => {
        try {
          return readFileSync(f).length > 0;
        } catch {
          return false;
        }
      });
      expect(found, link).toBe(true);
    }
  });
});

const NUMBERS = [
  "zero",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
].concat(["ten", "eleven", "twelve"]);

/* The bullet of the README's feature list that starts with these words, up
   to the next bullet. A count is optional: one that is not written cannot go
   stale, but one that is written must be the code's. */
function bullet(doc: string, words: string): { count: number | null; text: string } {
  const at = doc.search(new RegExp(`^- \\*\\*(\\w+ )?${words}\\.\\*\\*`, "im"));
  if (at < 0) throw new Error(`No bullet "${words}" in README.md`);
  const rest = doc.slice(at + 2);
  const text = rest.slice(0, rest.search(/^- /m) < 0 ? undefined : rest.search(/^- /m));
  const word = text.match(/^\*\*(\w+) /)?.[1]?.toLowerCase();
  const count = word && NUMBERS.includes(word) ? NUMBERS.indexOf(word) : null;
  return { count, text: text.replace(/\s+/g, " ") };
}

const says = (text: string, word: string) =>
  new RegExp(`\\b${word.replace(/_/g, "[-_ ]")}\\b`, "i").test(text);

describe("the README and the guides follow the code", () => {
  const readme = read("README.md");

  /* The README is read by people, so it names a type as Settings does:
     Sprint and Tasks, never iteration and relation (USH-663). */
  it("count and name every property type", () => {
    const { count, text } = bullet(readme, "property types");
    if (count !== null) expect(count).toBe(PROPERTY_TYPES.length);
    expect(PROPERTY_TYPES.filter((t) => !says(text, PROPERTY_TYPE_LABEL[t]))).toEqual([]);
  });

  it("count and name every kind of view", () => {
    const { count, text } = bullet(readme, "kinds of view");
    if (count !== null) expect(count).toBe(VIEW_KINDS.length);
    expect(VIEW_KINDS.filter((k) => !says(text, k))).toEqual([]);
  });

  it("state no other count of the types or the kinds", () => {
    const counts = [...readme.matchAll(/\b(\w+) (property types|kinds of views?)\b/gi)]
      .map((m) => ({ word: m[1].toLowerCase(), what: m[2].toLowerCase() }))
      .filter((c) => NUMBERS.includes(c.word));
    for (const c of counts) {
      const want = c.what === "property types" ? PROPERTY_TYPES.length : VIEW_KINDS.length;
      expect(NUMBERS.indexOf(c.word), `${c.word} ${c.what}`).toBe(want);
    }
  });

  it("describe every kind of view in the views guide", () => {
    const doc = read("website/src/content/docs/guides/views.mdx");
    const row = (k: (typeof VIEW_KINDS)[number]) =>
      new RegExp(`^\\| \\*\\*${VIEW_KIND_LABEL[k]}\\*\\* +\\|`, "m").test(doc);
    expect(VIEW_KINDS.filter((k) => !row(k))).toEqual([]);
    const heading = doc.match(/^## .*kinds.*$/im)?.[0] ?? "";
    expect(heading).not.toBe("");
    expect(NUMBERS.filter((n) => says(heading, n))).toEqual([]);
  });
});

/* The folder of every route.ts under a directory, as a path below it. */
function routeFiles(dir: string, below = ""): string[] {
  return readdirSync(path.join(dir, below), { withFileTypes: true }).flatMap((e) => {
    const at = below ? `${below}/${e.name}` : e.name;
    if (e.isDirectory()) return routeFiles(dir, at);
    return e.name === "route.ts" ? [below] : [];
  });
}

/* The routes "Routes with no page" writes with an ellipsis, as
   `/api/lists…` or `…/import/preview`, so no whole path is there to match. */
const WRITTEN_SHORT: ((route: string) => boolean)[] = [
  (r) => r === "/api/lists" || r.startsWith("/api/lists/"),
  (r) => r === "/api/charts" || r.startsWith("/api/charts/"),
  (r) => r === "/api/projects/{}/import/preview",
  (r) => r === "/api/projects/{}/sprints",
  (r) => r === "/api/projects/{}/look/apply",
];

describe("the API pages hold together", () => {
  it("open every page under api/ from the sidebar", () => {
    const config = read("website/astro.config.mjs");
    const dir = path.resolve(process.cwd(), "website/src/content/docs/api");
    const pages = readdirSync(dir)
      .filter((f) => f.endsWith(".mdx"))
      .map((f) => (f === "index.mdx" ? "/api/" : `/api/${f.replace(/\.mdx$/, "")}/`));
    expect(pages.filter((link) => !config.includes(`link: "${link}"`))).toEqual([]);
  });

  it("name every route the server has", () => {
    const dir = path.resolve(process.cwd(), "website/src/content/docs/api");
    const said = new Set<string>();
    for (const file of readdirSync(dir).filter((f) => f.endsWith(".mdx"))) {
      const doc = readFileSync(path.join(dir, file), "utf8");
      for (const m of doc.matchAll(/\/api\/[\w\-/{}]*\w}?/g))
        said.add(m[0].replace(/\{\w+\}/g, "{}"));
    }
    const routes = routeFiles(path.resolve(process.cwd(), "src/app/api")).map((f) =>
      `/api/${f}`.replace(/\[\w+\]/g, "{}"),
    );
    expect(routes.length).toBeGreaterThan(90);
    expect(routes.filter((r) => !said.has(r) && !WRITTEN_SHORT.some((s) => s(r)))).toEqual([]);
  });

  it("show the example agent as the repository holds it", () => {
    const doc = read("website/src/content/docs/agents/example.mdx");
    const block = doc.match(/```js title="examples\/agent\.mjs"\n([\s\S]*?)```\n/)?.[1];
    expect(block).toBe(read("examples/agent.mjs"));
  });
});

/* Every table the schema makes, by the name Postgres knows it by. */
function tables(): string[] {
  const source = read("src/db/schema.ts");
  return [...source.matchAll(/pgTable\(\s*"(\w+)"/g)].map((m) => m[1]);
}

describe("the data model follows the schema", () => {
  const all = tables();

  it("reads the tables of the schema", () => {
    expect(all.length).toBeGreaterThanOrEqual(31);
    expect(all).toContain("chart_sources");
  });

  it("names every table on the page, in the drawing and in the README", () => {
    const page = read("website/src/content/docs/internals/data-model.mdx");
    const drawing = read("website/src/components/DataModel.astro");
    const readme = read("README.md");
    expect(
      all.filter((t) => !page.includes(`| \`${t}\` |`)),
      "data-model.mdx",
    ).toEqual([]);
    expect(
      all.filter((t) => !drawing.includes(`label: '${t}'`)),
      "DataModel.astro",
    ).toEqual([]);
    expect(
      all.filter((t) => !new RegExp(`\\b${t}\\b`).test(readme)),
      "README.md",
    ).toEqual([]);
  });
});
