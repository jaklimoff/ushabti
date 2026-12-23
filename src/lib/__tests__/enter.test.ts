import { describe, expect, it } from "vitest";
import { isEnter } from "../enter";

describe("the Enter that sends a box", () => {
  it("is a plain Enter", () => {
    expect(isEnter({ key: "Enter" })).toBe(true);
    expect(isEnter({ key: "Enter", nativeEvent: { key: "Enter", isComposing: false } })).toBe(true);
    expect(isEnter({ key: "a" })).toBe(false);
  });

  it("is never the one that ends a composed word", () => {
    expect(isEnter({ key: "Enter", isComposing: true })).toBe(false);
    expect(isEnter({ key: "Enter", nativeEvent: { key: "Enter", isComposing: true } })).toBe(false);
    // Safari, just after the word ends: only the key code says so.
    expect(isEnter({ key: "Enter", nativeEvent: { key: "Enter", keyCode: 229 } })).toBe(false);
  });
});
