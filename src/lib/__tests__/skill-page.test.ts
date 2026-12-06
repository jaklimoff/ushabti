import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const read = (file: string) => readFileSync(path.resolve(process.cwd(), file), "utf8");

/* `READS` in board.mjs names every command and the flags it takes, because a
   flag a command does not read is refused. So it is the list the page owes,
   and a command added later fails here until the page names it. */
function reads(): Record<string, string[]> {
  const source = read("examples/skill/ushabti/board.mjs");
  const body = source.match(/^const READS = \{\n([\s\S]*?)\n\};/m)?.[1];
  if (!body) throw new Error("No READS in board.mjs");
  const out: Record<string, string[]> = {};
  for (const m of body.matchAll(/^\s*"?([\w-]+)"?: \[([^\]]*)\],?$/gm)) {
    out[m[1]] = [...m[2].matchAll(/"([\w-]+)"/g)].map((f) => f[1]);
  }
  return out;
}

describe("the skill page names what board.mjs does", () => {
  const page = read("website/src/content/docs/agents/skill.mdx");
  const block = page.match(
    /`node board\.mjs help` prints the list[^\n]*\n\n```text\n([\s\S]*?)\n```/,
  )?.[1];
  const commands = reads();

  it("reads the commands of board.mjs", () => {
    expect(Object.keys(commands)).toEqual(expect.arrayContaining(["help", "watch", "update"]));
    expect(block).toBeTruthy();
  });

  it("lists every command, each at the start of a line", () => {
    const missing = Object.keys(commands).filter(
      (c) =>
        c !== "help" && !new RegExp(`^${c.replace(/-/g, "\\-")}(?![\\w-])`, "m").test(block ?? ""),
    );
    expect(missing).toEqual([]);
    expect(page).toContain("`node board.mjs help`");
  });

  it("names every flag a command takes, and --project", () => {
    const flags = new Set(Object.values(commands).flat());
    flags.add("project");
    flags.add("file");
    expect([...flags].filter((f) => !page.includes(`--${f}`))).toEqual([]);
    expect(page).toContain("USHABTI_PROJECT");
  });
});
