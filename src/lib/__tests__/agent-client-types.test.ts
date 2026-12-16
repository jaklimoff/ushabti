import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

/* The agent's client is plain JavaScript served whole, so only its JSDoc
   types tie it to the server. This compiles it as `npm run typecheck` does,
   once as it is and once with a field it reads renamed in memory. */

const ROOT = resolve(__dirname, "../../..");
const CLIENT = join(ROOT, "examples/skill/ushabti/board.mjs");
const TYPES = join(ROOT, "src/lib/types.ts");

function compile(rename?: { from: string; to: string }) {
  const config = ts.getParsedCommandLineOfConfigFile(
    join(ROOT, "tsconfig.agent.json"),
    {},
    { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} },
  );
  if (!config) throw new Error("tsconfig.agent.json could not be read.");
  const host = ts.createCompilerHost(config.options);
  const read = host.readFile;
  host.readFile = (file) => {
    const text = read(file);
    if (!rename || text === undefined || resolve(file) !== TYPES) return text;
    if (!text.includes(rename.from)) throw new Error(`${rename.from} is not in types.ts.`);
    return text.replace(rename.from, rename.to);
  };
  const program = ts.createProgram({ rootNames: config.fileNames, options: config.options, host });
  return ts
    .getPreEmitDiagnostics(program)
    .map((d) => ts.flattenDiagnosticMessageText(d.messageText, "\n"));
}

describe("the agent client's types", () => {
  it("checks the one file, with no runtime import of the repository", () => {
    const source = readFileSync(CLIENT, "utf8");
    expect(source.split("\n")[1]).toBe("// @ts-check");
    const imports = [...source.matchAll(/^import .* from "([^"]+)";$/gm)].map((m) => m[1]);
    expect(imports.length).toBeGreaterThan(0);
    expect(imports.every((name) => name.startsWith("node:"))).toBe(true);
    // A type's import(...) sits in a comment; a dynamic one in code would load the repository.
    const code = source
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .split("\n")
      .filter((line) => !line.trim().startsWith("//"));
    expect(code.filter((line) => /\bimport\(/.test(line))).toEqual([]);
  });

  it("passes as it is, and fails when a field the watcher reads is renamed", () => {
    expect(compile()).toEqual([]);
    const errors = compile({
      from: "  taskKey: string | null;",
      to: "  taskKeyGone: string | null;",
    });
    expect(errors.some((e) => e.includes("'taskKey' does not exist"))).toBe(true);
  }, 120_000);
});
