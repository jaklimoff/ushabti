import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { BOARD_TOOLS, EDIT_TOOLS, watchCommand } from "../watch-command";

/**
 * Connect prints two watch commands, and the docs a person reads before it
 * print the same two. A tool added in one place and not the others tells
 * somebody an agent can do what it cannot.
 */
const read = (file: string) => readFileSync(path.resolve(process.cwd(), file), "utf8");

const DOCS = [
  "README.md",
  "examples/skill/ushabti/SKILL.md",
  "website/src/content/docs/agents/connect.mdx",
];

/** Every --allowedTools list a file prints, in the order it prints them. */
const toolsIn = (text: string) =>
  [...text.matchAll(/--allowedTools "([^"]*)"/g)].map((found) => found[1]);

describe("the two watch commands", () => {
  it("are the board's tools, then those and the tools that change files", () => {
    expect(BOARD_TOOLS).toBe("Bash(node:*)");
    expect(EDIT_TOOLS).toBe(`${BOARD_TOOLS} Edit Write Bash(git:*)`);
  });

  it("the Connect panel prints both, the board's first", () => {
    const panel = read("src/components/settings/PeoplePanel.tsx");
    const plain = panel.indexOf("watchCommand(BOARD_TOOLS)");
    const edits = panel.indexOf("watchCommand(EDIT_TOOLS)");
    expect(plain).toBeGreaterThan(0);
    expect(edits).toBeGreaterThan(plain);
    expect(toolsIn(panel)).toEqual([]);
  });

  for (const file of DOCS) {
    it(`${file} prints the same two, word for word`, () => {
      const text = read(file);
      expect(toolsIn(text)).toEqual([BOARD_TOOLS, EDIT_TOOLS]);
      expect(text).toContain(watchCommand(BOARD_TOOLS));
      expect(text).toContain(watchCommand(EDIT_TOOLS));
    });
  }
});
