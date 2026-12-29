import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_PROPERTIES } from "../defaults";

/**
 * An agent copies the commands of SKILL.md as they stand, and the client
 * refuses an option the board does not have. So each one is real on a new
 * project.
 */
const SKILL = readFileSync(path.resolve(process.cwd(), "examples/skill/ushabti/SKILL.md"), "utf8");

/** `board.mjs set KEY Property value`, each part bare or in quotes. */
const SET = /board\.mjs set \S+ ("[^"]+"|\S+) ("[^"]+"|\S+)/g;
/** Lists of links and of tasks, which the skill tells a team to add. They have no options. */
const NO_OPTIONS = ["Pull requests", "Duplicate of"];
const bare = (word: string) => word.replace(/^"|"$/g, "");

describe("the options SKILL.md sets", () => {
  const sets = [...SKILL.matchAll(SET)].map((m) => [bare(m[1]), bare(m[2])]);

  it("finds the commands", () => {
    expect(sets).toContainEqual(["Status", "Ready"]);
  });

  it("sets only what a new project has", () => {
    for (const [name, value] of sets) {
      if (NO_OPTIONS.includes(name)) continue;
      const property = DEFAULT_PROPERTIES.find((p) => p.name === name);
      expect(property, `the property ${name}`).toBeDefined();
      if (property?.options) expect(property.options.map((o) => o.name)).toContain(value);
    }
  });

  it("names no option In review", () => {
    expect(SKILL).not.toMatch(/in review/i);
  });
});
