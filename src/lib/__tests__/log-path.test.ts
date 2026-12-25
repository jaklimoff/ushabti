import { describe, expect, it } from "vitest";
import { HIDDEN, loggablePath } from "@/lib/log-path";

/* A log line must not hold a link that opens an account or a project. */
describe("loggablePath", () => {
  it("hides the token of a reset link", () => {
    expect(loggablePath("/reset/ushr_abc123")).toBe(`/reset/${HIDDEN}`);
  });

  it("hides the token of an invite link", () => {
    expect(loggablePath("/invite/ushi_abc123")).toBe(`/invite/${HIDDEN}`);
  });

  it("drops the query and the fragment of a token page", () => {
    expect(loggablePath("/reset/ushr_abc?token=ushr_abc#x")).toBe(`/reset/${HIDDEN}`);
    expect(loggablePath("/invite/ushi_abc/?next=/p/1")).toBe(`/invite/${HIDDEN}`);
  });

  it("hides whatever follows, even a token with no prefix", () => {
    expect(loggablePath("/invite/abc/def")).toBe(`/invite/${HIDDEN}`);
  });

  it("keeps every other path as it came", () => {
    expect(loggablePath("/p/abc")).toBe("/p/abc");
    expect(loggablePath("/p/abc?task=USH-1")).toBe("/p/abc?task=USH-1");
    expect(loggablePath("/reset")).toBe("/reset");
    expect(loggablePath("/reset/")).toBe("/reset/");
    expect(loggablePath("/resets/x")).toBe("/resets/x");
    expect(loggablePath("/api/auth/reset")).toBe("/api/auth/reset");
    expect(loggablePath("")).toBe("");
  });
});
