import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/*
 * A CSS module renames every keyframe name it writes, even one it does not
 * define, so a module that names a keyframe of globals.css bare plays nothing
 * and says nothing. It has to reach the name through a variable.
 */

const ROOT = join(__dirname, "..", "..");
const GLOBALS = readFileSync(join(ROOT, "src/app/globals.css"), "utf8");

/** Keeps the newlines, so a line number still points at the file. */
const withoutComments = (css: string) =>
  css.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ""));

function globalKeyframes(css: string): string[] {
  return [...withoutComments(css).matchAll(/@keyframes\s+([\w-]+)/g)].map((m) => m[1]);
}

/** The globals keyframes a module names bare, one entry for each line. */
function bareNames(css: string, names: string[]): string[] {
  const found: string[] = [];
  withoutComments(css)
    .split("\n")
    .forEach((line, i) => {
      for (const name of names) {
        if (new RegExp(`(?<![\\w-])${name}(?![\\w-])`).test(line)) found.push(`${i + 1}: ${name}`);
      }
    });
  return found;
}

function modules(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return modules(path);
    return entry.name.endsWith(".module.css") ? [path] : [];
  });
}

const NAMES = globalKeyframes(GLOBALS);

describe("keyframes of globals.css in a CSS module", () => {
  it("finds the keyframes globals.css defines", () => {
    expect(NAMES).toEqual(
      expect.arrayContaining([
        "ushabti-pulse",
        "ushabti-fade-in",
        "ushabti-panel-in",
        "ushabti-scan",
      ]),
    );
  });

  it("catches a bare name and lets a variable through", () => {
    const css = `
      .a { animation: ushabti-pulse 2s infinite; }
      /* ushabti-scan in a comment is fine */
      .b { animation: var(--scan-keyframes) 2s linear infinite; }
      .c { animation-name: ushabti-fade-in; }
      .d { animation: ushabti-pulse-ish 1s; }
    `;
    expect(bareNames(css, NAMES)).toEqual(["2: ushabti-pulse", "5: ushabti-fade-in"]);
  });

  it("no module names one bare", () => {
    const bare = modules(join(ROOT, "src")).flatMap((file) =>
      bareNames(readFileSync(file, "utf8"), NAMES).map((at) => `${relative(ROOT, file)}:${at}`),
    );
    expect(bare).toEqual([]);
  });

  it("every keyframe variable a module reads is defined in globals.css", () => {
    const defined = new Set([...GLOBALS.matchAll(/(--[\w-]+-keyframes)\s*:/g)].map((m) => m[1]));
    const read = modules(join(ROOT, "src")).flatMap((file) =>
      [...readFileSync(file, "utf8").matchAll(/var\((--[\w-]+-keyframes)\)/g)].map((m) => m[1]),
    );
    expect(read.length).toBeGreaterThan(0);
    expect(read.filter((name) => !defined.has(name))).toEqual([]);
  });
});
