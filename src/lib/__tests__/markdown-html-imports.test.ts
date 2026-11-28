import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/* Markdown becomes HTML in one place, which sanitises it, and the editor
   chunk and the board's first load carry neither marked nor DOMPurify. */
const root = path.resolve(process.cwd(), "src");
const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === "__tests__" ? [] : sources(full);
    return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [full] : [];
  });
const importers = (pattern: RegExp) =>
  sources(root)
    .filter((f) => pattern.test(readFileSync(f, "utf8")))
    .map((f) => path.relative(root, f))
    .sort();

describe("the markdown render", () => {
  it("is imported only by the module that sanitises it", () => {
    expect(importers(/from ["'][^"']*markdown-render["']/)).toEqual([
      "components/board/markdown-html.ts",
    ]);
    expect(importers(/from ["']dompurify["']/)).toEqual(["components/board/markdown-html.ts"]);
    expect(importers(/from ["']marked["']/)).toEqual(["lib/markdown-render.ts"]);
  });

  it("reaches Markdown only through a dynamic import", () => {
    expect(importers(/from ["'][^"']*markdown-html["']/)).toEqual([]);
    const markdown = readFileSync(path.join(root, "components/board/Markdown.tsx"), "utf8");
    expect(markdown).toContain('import("./markdown-html")');
  });
});
