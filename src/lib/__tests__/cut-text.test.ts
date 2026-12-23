import { describe, expect, it } from "vitest";
import { cutText } from "@/lib/cut-text";

describe("cutText", () => {
  it("never ends in half an emoji", () => {
    expect(cutText("ab😀", 3)).toBe("ab");
    expect(cutText("ab😀", 4)).toBe("ab😀");
    expect(cutText("ab😀cd", 4)).toBe("ab😀");
    expect(cutText("abcdef", 3)).toBe("abc");
    expect(cutText("short", 200)).toBe("short");
  });
});
