import { describe, expect, it } from "vitest";
import { isMoment, readLimit } from "@/lib/moment";

describe("a moment and a limit in a request", () => {
  it("reads a moment only in the years 0001 to 9999", () => {
    expect(isMoment("2026-12-23T10:00:00Z")).toBe(true);
    expect(isMoment("9999-12-31T23:59:59Z")).toBe(true);
    expect(isMoment("+275760-09-13T00:00:00.000Z")).toBe(false);
    expect(isMoment("0000-12-31T00:00:00Z")).toBe(false);
    expect(isMoment("soon")).toBe(false);
  });

  it("cuts a limit to a whole number in its range", () => {
    expect(readLimit("10.5", 200, 1, 500)).toBe(10);
    expect(readLimit("0.5", 200, 1, 500)).toBe(1);
    expect(readLimit("9000", 200, 1, 500)).toBe(500);
    expect(readLimit("-3", 200, 1, 500)).toBe(1);
    expect(readLimit(null, 200, 1, 500)).toBe(200);
    expect(readLimit("0", 200, 1, 500)).toBe(200);
    expect(readLimit("lots", 200, 1, 500)).toBe(200);
  });
});
