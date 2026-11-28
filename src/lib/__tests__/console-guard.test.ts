import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = join(process.cwd(), "src");

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory())
      return name === "__tests__" || name === "test" ? [] : files(path);
    return path;
  });
}

/* Every server line goes through log(), so one search finds them all. */
describe("The server log", () => {
  it("is written only by src/lib/log.ts", () => {
    const callers = files(SRC)
      .filter((path) => /\.ts$/.test(path) && !/\.test\.ts$/.test(path))
      .map((path) => relative(process.cwd(), path))
      .filter((path) => path !== join("src", "lib", "log.ts"))
      .filter((path) => /console\.(error|warn)\b/.test(readFileSync(path, "utf8")));
    expect(callers).toEqual([]);
  });
});
