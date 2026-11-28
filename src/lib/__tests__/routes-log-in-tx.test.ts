import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/*
 * A line written after its change committed is lost when the process dies
 * between the two, and a watcher of /activity never hears of the change. So
 * a route writes its line through `logActivityIn`, inside the transaction of
 * the change, and rings after the commit.
 */
function routes(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return routes(full);
    return entry.name === "route.ts" ? [full] : [];
  });
}

describe("the routes", () => {
  it("write no feed line after the commit", () => {
    const root = path.join(process.cwd(), "src/app/api");
    const files = routes(root);
    expect(files.length).toBeGreaterThan(20);
    const late = files
      .filter((file) => /\blogActivity(All)?\(/.test(readFileSync(file, "utf8")))
      .map((file) => path.relative(root, file));
    expect(late).toEqual([]);
  });
});
