import { describe, expect, test, vi } from "vitest";
import { ready } from "./ready";

describe("ready()", () => {
  test("answers then, catch and finally at once and never rejects", () => {
    const f = vi.fn((x: number) => x + 1);
    const g = vi.fn();
    const h = vi.fn();
    const failed = vi.fn();
    const chain = ready(41).then(f, failed).catch(g).finally(h);
    expect(f).toHaveBeenCalledTimes(1);
    expect(f).toHaveBeenCalledWith(41);
    expect(g).not.toHaveBeenCalled();
    expect(failed).not.toHaveBeenCalled();
    expect(h).toHaveBeenCalledTimes(1);
    let seen: unknown;
    void chain.then((v) => (seen = v));
    expect(seen).toBe(42);
  });

  test("what then answers carries catch and finally too, as dynamic() calls them", () => {
    const next = ready("chunk").then((v) => v);
    expect(typeof next.then).toBe("function");
    expect(typeof next.catch).toBe("function");
    expect(typeof next.finally).toBe("function");
  });
});
