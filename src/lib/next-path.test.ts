import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loginFor } from "./next-path";

describe("loginFor", () => {
  it("carries the path and its query", () => {
    expect(loginFor("/inbox")).toBe("/login?next=%2Finbox");
    expect(loginFor("/p/a/changelog?shown=1")).toBe("/login?next=%2Fp%2Fa%2Fchangelog%3Fshown%3D1");
  });

  it("drops a path to another site", () => {
    expect(loginFor("//evil.example")).toBe("/login");
  });
});

/** Every file under a folder, as a path. */
function filesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? filesUnder(join(dir, entry.name)) : [join(dir, entry.name)],
  );
}

describe("the signed-in pages", () => {
  // A bare sign-in lands the person on Home, and they have to find the page again.
  it("never send anybody to a bare sign-in", () => {
    const bare = filesUnder(join(process.cwd(), "src/app/(app)"))
      .filter((file) => /\.tsx?$/.test(file))
      .filter((file) => /redirect\(\s*["'`]\/login["'`]\s*\)/.test(readFileSync(file, "utf8")));
    expect(bare).toEqual([]);
  });
});
