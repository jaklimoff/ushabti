import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/*
 * Corners follow what they round, and anything that floats takes a token: a
 * shadow written by hand was one wide black blur that read as a smudge.
 */

const root = join(__dirname, "..", "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");
const globals = read("app/globals.css");

function token(name: string): string {
  const match = globals.match(new RegExp(`\\n\\s*${name}:\\s*([^;]+);`));
  expect(match, name).not.toBeNull();
  return match![1].replace(/\s+/g, " ").trim();
}

function bodyOf(path: string, selector: string): string {
  const css = read(path);
  /* The rule of the selector alone: a line that ends a selector list, as
     `.a,\n.b {`, is a rule of the whole list, which is not the one asked. */
  let at = css.indexOf(`\n${selector} {`);
  while (at > 0 && css.slice(0, at).trimEnd().endsWith(","))
    at = css.indexOf(`\n${selector} {`, at + 1);
  expect(at, `${selector} in ${path}`).toBeGreaterThanOrEqual(0);
  return css.slice(at, css.indexOf("}", at));
}

function modules(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return modules(path);
    return entry.name.endsWith(".module.css") ? [path] : [];
  });
}

describe("radius and shadow tokens", () => {
  it.each([
    ["--r-xs", "4px"],
    ["--r-sm", "6px"],
    ["--r-md", "8px"],
    ["--r-lg", "12px"],
    ["--r-xl", "16px"],
    ["--r-card", "8px"],
    [
      "--shadow-menu",
      "0 0 0 1px rgba(255, 255, 255, 0.08), 0 2px 4px rgba(0, 0, 0, 0.3), 0 12px 24px rgba(0, 0, 0, 0.4), 0 24px 48px rgba(0, 0, 0, 0.3)",
    ],
    [
      "--shadow-drag",
      "0 0 0 1px rgba(255, 255, 255, 0.1), inset 0 1px 0 rgba(255, 255, 255, 0.05), 0 2px 4px rgba(0, 0, 0, 0.3), 0 16px 32px rgba(0, 0, 0, 0.45), 0 32px 64px rgba(0, 0, 0, 0.35)",
    ],
    [
      "--shadow-card",
      "0 0 0 1px rgba(255, 255, 255, 0.06), inset 0 1px 0 rgba(255, 255, 255, 0.03), 0 1px 2px rgba(0, 0, 0, 0.35)",
    ],
    [
      "--shadow-button",
      "inset 0 1px 0 rgba(255, 255, 255, 0.07), 0 0 0 1px rgba(255, 255, 255, 0.08), 0 1px 2px rgba(0, 0, 0, 0.4)",
    ],
    [
      "--shadow-button-primary",
      "inset 0 1px 0 rgba(255, 255, 255, 0.35), inset 0 -1px 0 rgba(0, 0, 0, 0.18), 0 0 0 1px rgba(5, 36, 43, 0.6), 0 1px 2px rgba(0, 0, 0, 0.45), 0 4px 10px -2px rgba(63, 176, 200, 0.25)",
    ],
  ])("%s is %s", (name, value) => {
    expect(token(name)).toBe(value);
  });
});

describe("floating panels", () => {
  const panels: [string, string][] = [
    ["components/ui/ui.module.css", ".selectMenu"],
    ["components/ui/Sidebar.module.css", ".sheet"],
    ["components/ui/UserMenu.module.css", ".menu"],
    ["components/board/controls/controls.module.css", ".menu"],
    ["components/board/panel.module.css", ".menu"],
    ["components/board/panel.module.css", ".columnsMenu"],
    ["components/settings/settings.module.css", ".swatchPop"],
    ["components/settings/settings.module.css", ".rolePop"],
    ["components/settings/settings.module.css", ".chipPop"],
    ["components/board/board.module.css", ".popover"],
    ["components/board/board.module.css", ".columnStrip .addColumnForm"],
    ["components/board/board.module.css", ".mentionList"],
  ];
  it.each(panels)("%s %s floats on --shadow-menu and --r-lg, with no border", (path, sel) => {
    const body = bodyOf(path, sel);
    expect(body).toContain("box-shadow: var(--shadow-menu);");
    expect(body).toContain("border-radius: var(--r-lg);");
    expect(body).not.toMatch(/border:\s*1px/);
  });

  // A tooltip and a toast float too, but keep a control's corner.
  it.each([
    ["components/ui/ui.module.css", ".toast"],
    ["components/ui/Sidebar.module.css", ".tip"],
    ["components/projects/ProjectList.module.css", ".chartTip"],
    ["components/board/board.module.css", ".chipTip"],
    ["components/board/board.module.css", ".listenerTip"],
  ])("%s %s floats on --shadow-menu with --r-sm", (path, sel) => {
    const body = bodyOf(path, sel);
    expect(body).toContain("box-shadow: var(--shadow-menu);");
    expect(body).toContain("border-radius: var(--r-sm);");
    expect(body).not.toMatch(/border:\s*1px/);
  });

  it("a lifted pill and the card under the pointer use --shadow-drag", () => {
    for (const sel of [".pillLifted", ".cardOverlay"]) {
      expect(bodyOf("components/board/board.module.css", sel)).toContain("var(--shadow-drag)");
    }
  });
});

describe("shadows in the modules", () => {
  it("no module writes a blur over 2px by hand", () => {
    const found: string[] = [];
    for (const path of modules(root)) {
      const css = readFileSync(path, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
      for (const match of css.matchAll(/box-shadow\s*:([^;]*);/g)) {
        for (const layer of match[1].split(/,(?![^(]*\))/)) {
          const lengths = layer.replace(/\([^)]*\)/g, "()").match(/-?[\d.]+px/g) ?? [];
          if (lengths.length >= 3 && parseFloat(lengths[2]) > 2) {
            found.push(`${relative(root, path)}: ${match[0].trim()}`);
          }
        }
      }
    }
    expect(found).toEqual([]);
  });
});
