import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * What a page loads is what its static imports reach. A lazy `import()` is a
 * chunk of its own and a type import is nothing at all, so neither counts.
 * Walking the files keeps the pages off the board from loading the board
 * again by one import, which no size check would name.
 */
const root = resolve(dirname(new URL(import.meta.url).pathname), "../../..");
const src = join(root, "src");

const STATIC_IMPORT = /^\s*(?:import|export)\s+(?!type\b)(?:[^"';]*?\sfrom\s+)?["']([^"']+)["']/gm;

function resolveImport(from: string, spec: string): string | null {
  let base: string;
  if (spec.startsWith("@/")) base = join(src, spec.slice(2));
  else if (spec.startsWith(".")) base = resolve(dirname(from), spec);
  else return null;
  for (const tail of ["", ".ts", ".tsx", "/index.ts", "/index.tsx"]) {
    const file = base + tail;
    if (existsSync(file) && statSync(file).isFile()) return file;
  }
  return null;
}

function reached(starts: string[]): Set<string> {
  const seen = new Set<string>();
  const todo = [...starts];
  while (todo.length) {
    const file = todo.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    if (!/\.(ts|tsx)$/.test(file)) continue;
    for (const [, spec] of readFileSync(file, "utf8").matchAll(STATIC_IMPORT)) {
      const next = resolveImport(file, spec);
      if (next) todo.push(next);
    }
  }
  return seen;
}

const isClient = (file: string) =>
  /\.tsx?$/.test(file) && /^\s*["']use client["']/.test(readFileSync(file, "utf8"));

/** What a page sends to the browser: everything its client modules reach. */
const browserOf = (page: string) => reached([...reached([page])].filter(isClient));

const app = (path: string) => join(src, "app", path);
const store = join(src, "components/board/store.tsx");
const filters = join(src, "lib/filters.ts");

describe("the pages off the board", () => {
  it.each([
    ["the public changelog", "changelog/[slug]/page.tsx"],
    ["Account", "(app)/account/page.tsx"],
    ["the project list", "(app)/projects/page.tsx"],
    ["a new list", "(app)/lists/new/page.tsx"],
    ["a list's editor", "(app)/lists/[listId]/edit/page.tsx"],
    ["the layout every page shares", "(app)/layout.tsx"],
  ])("%s loads no board store", (_, page) => {
    expect(browserOf(app(page))).not.toContain(store);
  });

  it.each([
    ["the public changelog", "changelog/[slug]/page.tsx"],
    ["Account", "(app)/account/page.tsx"],
    ["the layout every page shares", "(app)/layout.tsx"],
  ])("%s loads no filter code", (_, page) => {
    expect(browserOf(app(page))).not.toContain(filters);
  });

  it("the list forms load only the filter code their chips use", () => {
    const files = reached([
      join(src, "components/lists/NewList.tsx"),
      join(src, "components/lists/ListEditor.tsx"),
    ]);
    expect(files).not.toContain(store);
    expect(files).not.toContain(join(src, "lib/lists.ts"));
    expect(files).not.toContain(join(src, "lib/pulse.ts"));
  });
});

function clientFiles(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: "utf8" })
    .map((name) => join(dir, name))
    .filter((file) => !/\.test\.tsx?$/.test(file) && isClient(file));
}

describe("package.json", () => {
  it("reaches no browser module, which gets the version alone", () => {
    const browser = reached(clientFiles(src));
    const json = [...browser].filter((f) => f.endsWith("package.json"));
    expect(json).toEqual([]);
  });

  it("would be caught if a browser module imported it", () => {
    expect(STATIC_IMPORT.test('import { version } from "../../../package.json";')).toBe(true);
    STATIC_IMPORT.lastIndex = 0;
    expect(resolveImport(join(src, "components/ui/x.tsx"), "../../../package.json")).toBe(
      join(root, "package.json"),
    );
  });
});
