import { describe, expect, test } from "vitest";
import { menuStep } from "./useMenu";

describe("menuStep", () => {
  test("walks down and up and stops at the ends", () => {
    expect(menuStep("ArrowDown", 0, 3)).toBe(1);
    expect(menuStep("ArrowDown", 2, 3)).toBe(2);
    expect(menuStep("ArrowUp", 1, 3)).toBe(0);
    expect(menuStep("ArrowUp", 0, 3)).toBe(0);
  });

  test("Home and End go to the ends, and nothing focused starts at an end", () => {
    expect(menuStep("Home", 2, 3)).toBe(0);
    expect(menuStep("End", 0, 3)).toBe(2);
    expect(menuStep("ArrowDown", -1, 3)).toBe(0);
    expect(menuStep("ArrowUp", -1, 3)).toBe(2);
  });

  test("other keys and an empty menu do nothing", () => {
    expect(menuStep("a", 0, 3)).toBe(-1);
    expect(menuStep("ArrowDown", 0, 0)).toBe(-1);
  });
});
