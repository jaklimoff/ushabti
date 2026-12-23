import { describe, expect, it } from "vitest";
import { drawnColumnId, NO_VALUE } from "../board";

const options = [
  { id: "r1", shippedAt: "2026-12-01" },
  { id: "r2", shippedAt: null },
];
const release = { type: "select" as const, config: { dated: true }, options };

describe("the column a value is drawn in", () => {
  it("puts a shipped release in No release, as the board draws it", () => {
    expect(drawnColumnId("r1", release)).toBe(NO_VALUE);
    expect(drawnColumnId("r2", release)).toBe("r2");
    expect(drawnColumnId(null, release)).toBe(NO_VALUE);
  });

  it("keeps a shipped option of an undated select in its own column", () => {
    expect(drawnColumnId("r1", { ...release, config: null })).toBe("r1");
  });

  it("puts an option that is gone in the no value column", () => {
    expect(drawnColumnId("r9", release)).toBe(NO_VALUE);
  });

  it("keeps a person who left in their own column", () => {
    expect(drawnColumnId("u-1", { type: "person", config: null, options: [] })).toBe("u-1");
  });
});
