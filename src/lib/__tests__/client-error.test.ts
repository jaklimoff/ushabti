import { afterEach, describe, expect, it, vi } from "vitest";
import { reportOf } from "@/lib/client-error";

/* What a crashed page sends: never the token of the link it was opened by. */
describe("reportOf", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("sends an invite page's path without its token", () => {
    vi.stubGlobal("location", { pathname: "/invite/ushi_s3cr3t" });
    expect(reportOf(new Error("boom")).path).toBe("/invite/…");
  });

  it("sends a board page's path as it is", () => {
    vi.stubGlobal("location", { pathname: "/p/abc" });
    expect(reportOf(new Error("boom")).path).toBe("/p/abc");
  });
});
