import { describe, expect, test } from "vitest";
import { NEXT_MAX, loginFor, readNextPath } from "@/lib/next-path";

describe("readNextPath", () => {
  test("keeps a path on this site", () => {
    expect(readNextPath("/p/abc?task=X-1")).toBe("/p/abc?task=X-1");
    expect(readNextPath("/projects")).toBe("/projects");
  });

  test("refuses anything that could leave the site", () => {
    for (const raw of [
      "//evil.example",
      "/\\evil.example",
      "https://evil.example",
      "javascript:alert(1)",
      "",
      "p/abc",
      "/\tevil",
      `/${"a".repeat(NEXT_MAX)}`,
      null,
      undefined,
      ["/p/abc"],
    ]) {
      expect(readNextPath(raw)).toBeNull();
    }
  });

  test("takes exactly the longest path", () => {
    const path = `/${"a".repeat(NEXT_MAX - 1)}`;
    expect(readNextPath(path)).toBe(path);
  });

  test("loginFor carries the path, or nothing", () => {
    expect(loginFor("/p/abc?task=X-1")).toBe("/login?next=%2Fp%2Fabc%3Ftask%3DX-1");
    expect(loginFor("//evil.example")).toBe("/login");
  });
});
