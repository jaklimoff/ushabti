import { describe, expect, it, vi } from "vitest";
import { trackWrites, writeLine } from "../writes";

describe("whether a read may land", () => {
  it("keeps a read that no write crossed", () => {
    const again = vi.fn();
    const writes = trackWrites(again);
    const done = writes.begin();
    done();
    const read = writes.reading();
    expect(writes.keep(read)).toBe(true);
    expect(again).not.toHaveBeenCalled();
  });

  it("drops a read when a write goes out while it is out", () => {
    const again = vi.fn();
    const writes = trackWrites(again);
    const read = writes.reading();
    const done = writes.begin();
    expect(writes.keep(read)).toBe(false);
    expect(again).not.toHaveBeenCalled();
    done();
    expect(again).toHaveBeenCalledTimes(1);
  });

  it("drops a read that went out while a write was out, even if it comes back first", () => {
    const again = vi.fn();
    const writes = trackWrites(again);
    const done = writes.begin();
    const read = writes.reading();
    expect(writes.keep(read)).toBe(false);
    expect(again).not.toHaveBeenCalled();
    done();
    expect(again).toHaveBeenCalledTimes(1);
  });

  it("drops a read that went out while a write was out and comes back after it", () => {
    const again = vi.fn();
    const writes = trackWrites(again);
    const done = writes.begin();
    const read = writes.reading();
    done();
    expect(again).not.toHaveBeenCalled();
    expect(writes.keep(read)).toBe(false);
    expect(again).toHaveBeenCalledTimes(1);
  });

  it("drops a read that a write came and went during, and asks again at once", () => {
    const again = vi.fn();
    const writes = trackWrites(again);
    const read = writes.reading();
    writes.begin()();
    expect(writes.keep(read)).toBe(false);
    expect(again).toHaveBeenCalledTimes(1);
  });

  it("asks again only once the last write is answered", () => {
    const again = vi.fn();
    const writes = trackWrites(again);
    const first = writes.begin();
    const second = writes.begin();
    expect(writes.keep(writes.reading())).toBe(false);
    first();
    expect(again).not.toHaveBeenCalled();
    second();
    expect(again).toHaveBeenCalledTimes(1);
  });

  it("counts a write answered twice once", () => {
    const again = vi.fn();
    const writes = trackWrites(again);
    const first = writes.begin();
    const second = writes.begin();
    first();
    first();
    expect(writes.keep(writes.reading())).toBe(false);
    expect(again).not.toHaveBeenCalled();
    second();
    expect(again).toHaveBeenCalledTimes(1);
  });

  it("drops an older read that comes back after a newer one went out, and owes nothing", () => {
    const again = vi.fn();
    const writes = trackWrites(again);
    const older = writes.reading();
    const newer = writes.reading();
    expect(writes.keep(older)).toBe(false);
    expect(writes.keep(newer)).toBe(true);
    expect(again).not.toHaveBeenCalled();
  });

  it("asks nothing again when no read was dropped", () => {
    const again = vi.fn();
    const writes = trackWrites(again);
    writes.begin()();
    writes.begin()();
    expect(again).not.toHaveBeenCalled();
  });

  it("owes a failed read only when no newer read went out", () => {
    const writes = trackWrites(vi.fn());
    const older = writes.reading();
    expect(writes.newest(older)).toBe(true);
    const newer = writes.reading();
    expect(writes.newest(older)).toBe(false);
    expect(writes.newest(newer)).toBe(true);
  });
});

describe("requests on their way at the same moment", () => {
  it("reads once after the last of two crossed requests is answered", () => {
    const again = vi.fn();
    const writes = trackWrites(again);
    const first = writes.sending();
    const second = writes.sending();
    first();
    expect(again).not.toHaveBeenCalled();
    second();
    expect(again).toHaveBeenCalledTimes(1);
  });

  it("asks for no read after one request alone", () => {
    const again = vi.fn();
    const writes = trackWrites(again);
    writes.sending()();
    writes.sending()();
    expect(again).not.toHaveBeenCalled();
  });

  it("tells a clean read from a crossed one, whatever reads came after", () => {
    const writes = trackWrites(vi.fn());
    const clean = writes.reading();
    writes.reading();
    expect(writes.clean(clean)).toBe(true);
    const crossed = writes.reading();
    writes.begin()();
    expect(writes.clean(crossed)).toBe(false);
  });
});

/** A request the test answers by hand. */
function held<T = unknown>() {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe("the line of writes", () => {
  it("sends a key's writes one at a time, and other keys at once", async () => {
    const line = writeLine(() => () => {});
    const a1 = held();
    const a2 = held();
    const b1 = held();
    const sent: string[] = [];
    const one = line.run("a", { send: () => (sent.push("a1"), a1.promise) });
    const two = line.run("a", { send: () => (sent.push("a2"), a2.promise) });
    void line.run("b", { send: () => (sent.push("b1"), b1.promise) });
    expect(sent).toEqual(["a1", "b1"]);
    a1.reject(new Error("refused"));
    await expect(one).rejects.toThrow("refused");
    expect(sent).toEqual(["a1", "b1", "a2"]);
    a2.resolve("ok");
    await expect(two).resolves.toBe("ok");
  });

  it("drops a waiting value for a newer one of the same slot, and both get its answer", async () => {
    const line = writeLine(() => () => {});
    const first = held();
    const sent: string[] = [];
    void line.run("a", { send: () => (sent.push("move"), first.promise) });
    const old = line.run("a", { send: async () => (sent.push("low"), "low"), slot: "p" });
    const fresh = line.run("a", { send: async () => (sent.push("high"), "high"), slot: "p" });
    first.resolve(null);
    await expect(old).resolves.toBe("high");
    await expect(fresh).resolves.toBe("high");
    expect(sent).toEqual(["move", "high"]);
  });

  it("counts a write as out from the moment it joins the line", async () => {
    const writes = trackWrites(vi.fn());
    const line = writeLine(writes.begin);
    const first = held();
    void line.run("a", { send: () => first.promise });
    const waits = line.run("a", { send: async () => "ok" });
    const read = writes.reading();
    first.resolve(null);
    await waits;
    expect(writes.keep(read)).toBe(false);
  });

  it("sends what waits once on leave, with keepalive, and never again", async () => {
    const line = writeLine(() => () => {});
    const first = held();
    const sent: [string, boolean][] = [];
    void line.run("a", { send: (k) => (sent.push(["head", k]), first.promise), leaves: true });
    const waits = line.run("a", {
      send: async (k) => (sent.push(["pick", k]), "ok"),
      leaves: true,
    });
    line.leave();
    line.leave();
    expect(sent).toEqual([
      ["head", false],
      ["pick", true],
    ]);
    first.resolve(null);
    await expect(waits).resolves.toBe("ok");
    await tick();
    expect(sent).toHaveLength(2);
  });
});
