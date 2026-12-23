import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/*
 * A CSS module hands back undefined for a class it does not define, so a
 * component that names a lost class draws nothing and says nothing. Commit
 * 3ba59da0 took `.row` and `.hint` from a module three charts still named.
 */

const ROOT = join(__dirname, "..", "..");

/** Keeps the newlines, so a line number still points at the file. */
const withoutComments = (css: string) =>
  css.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ""));

/** Every class a module defines, wherever it stands in a selector. */
function definedClasses(css: string): Set<string> {
  const text = withoutComments(css).replace(/url\([^)]*\)/g, "");
  return new Set([...text.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)].map((m) => m[1]));
}

/** The names a file reads off `binding`, as `styles.row` or `styles["row-a"]`. */
function namedClasses(source: string, binding: string): string[] {
  const dot = new RegExp(`(?<![\\w$.])${binding}\\.([A-Za-z_$][\\w$]*)`, "g");
  const index = new RegExp(`(?<![\\w$.])${binding}\\[\\s*["'\`]([^"'\`$]+)["'\`]\\s*\\]`, "g");
  return [...source.matchAll(dot), ...source.matchAll(index)].map((m) => m[1]);
}

/** The modules a file imports, with the name it gives each one. */
function moduleImports(source: string): { binding: string; path: string }[] {
  return [
    ...source.matchAll(/import\s+([A-Za-z_$][\w$]*)\s+from\s+["']([^"']+\.module\.css)["']/g),
  ].map((m) => ({ binding: m[1], path: m[2] }));
}

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

function resolveModule(file: string, path: string): string {
  return path.startsWith("@/") ? join(ROOT, "src", path.slice(2)) : resolve(dirname(file), path);
}

describe("classes a component reads off its CSS module", () => {
  it("catches a lost class and lets a defined one through", () => {
    const css = `.chart { gap: 4px; } .card:hover .grip, .a.b { color: red; } /* .row */`;
    const defined = definedClasses(css);
    const named = namedClasses(`styles.chart; styles.row; styles["grip"]; other.hint`, "styles");
    expect(named.filter((name) => !defined.has(name))).toEqual(["row"]);
    expect(defined.has("b")).toBe(true);
  });

  it("names only classes the module defines", () => {
    const lost: string[] = [];
    for (const file of sources(join(ROOT, "src"))) {
      const source = readFileSync(file, "utf8");
      const body = source.replace(/^import[^;]*;/gm, "");
      for (const { binding, path } of moduleImports(source)) {
        const css = resolveModule(file, path);
        if (!existsSync(css)) {
          lost.push(`${relative(ROOT, file)}: ${path} is missing`);
          continue;
        }
        const defined = definedClasses(readFileSync(css, "utf8"));
        for (const name of new Set(namedClasses(body, binding))) {
          if (!defined.has(name)) lost.push(`${relative(ROOT, file)}: ${binding}.${name}`);
        }
      }
    }
    expect(lost).toEqual([]);
  });
});
