import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const read = (file: string) => readFileSync(path.resolve(process.cwd(), file), "utf8");

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&gt;/g, ">")
    .replace(/&lt;/g, "<")
    .replace(/&quot;/g, '"')
    .trim();

/* The README's "Run it" is the install people keep. The landing page must
   say the same lines, or a stranger copies something else (USH-757). */
function readmeCommands(): string[] {
  const section = read("README.md")
    .split(/^## Run it$/m)[1]
    ?.split(/^## /m)[0];
  const block = section?.match(/```bash\n([\s\S]*?)```/)?.[1];
  if (!block) throw new Error('No bash block under "## Run it" in README.md');
  return block.split("\n").filter((line) => line.trim() !== "");
}

const page = read("website/src/pages/index.astro");

describe("the landing page installs as the README does", () => {
  it("has the README's commands in the terminal, in order, word for word", () => {
    const lines = [...page.matchAll(/<div data-command>([\s\S]*?)<\/div>/g)].map((m) =>
      text(m[1]).replace(/^\$\s*/, ""),
    );
    expect(lines).toEqual(readmeCommands());
  });

  it("shows the last of them in the hero", () => {
    const hero = page.match(/<span class="t">([\s\S]*?)<\/span>/)?.[1];
    expect(hero && text(hero)).toBe(readmeCommands().at(-1));
  });

  it("no longer starts the development setup", () => {
    expect(page).not.toContain("git clone");
    expect(page).not.toContain("db:seed");
    expect(page).not.toContain("examples/agent.mjs");
  });

  it("says Safari drops the session on plain http and links to the proxy", () => {
    expect(page).toContain("Safari does not");
    expect(page).toContain('at("/start/self-host/#the-proxy-in-front")');
  });
});
