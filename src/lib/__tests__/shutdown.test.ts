import { afterEach, describe, expect, it, vi } from "vitest";
import { endStreams, holdStream, isStopping, onStop, owe } from "../shutdown";

describe("shutdown", () => {
  afterEach(() => vi.useRealTimers());

  it("ends every open stream on SIGTERM, refuses new ones, and leaves by the deadline", () => {
    vi.useFakeTimers();
    const ended: string[] = [];
    holdStream(() => ended.push("a"));
    const letGo = holdStream(() => ended.push("b"));
    holdStream(() => {
      throw new Error("already gone");
    });
    holdStream(() => ended.push("c"));
    letGo();

    const signals = new Map<string, () => void>();
    const exit = vi.fn();
    onStop((signal, listener) => signals.set(signal, listener), exit, { deadlineMs: 3_000 });
    expect(isStopping()).toBe(false);

    signals.get("SIGTERM")!();
    expect(ended).toEqual(["a", "c"]);
    expect(isStopping()).toBe(true);
    expect(exit).not.toHaveBeenCalled();

    /* A second signal does not start a second stop. */
    signals.get("SIGINT")!();
    vi.advanceTimersByTime(3_000);
    expect(exit).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(143);
    expect(endStreams()).toBe(0);
  });

  it("closes LISTEN after the goodbyes, and the pool only in Next's exit, well before the deadline", async () => {
    vi.useFakeTimers();
    const said: string[] = [];
    let written = () => {};
    holdStream(() => {
      said.push("stream ended");
      owe(new Promise<void>((resolve) => (written = resolve)).then(() => said.push("goodbye")));
    });
    const signals = new Map<string, () => void>();
    const exit = vi.fn((code: number) => said.push(`exit ${code}`));
    let nextExits: (code: number) => void = () => {};
    onStop((signal, listener) => signals.set(signal, listener), exit, {
      deadlineMs: 5_000,
      closeListen: async () => said.push("listen closed"),
      closePool: async () => said.push("pool closed"),
      beforeExit: (last) => (nextExits = last),
    });

    signals.get("SIGTERM")!();
    await vi.advanceTimersByTimeAsync(10);
    expect(said).toEqual(["stream ended"]);
    written();
    await vi.advanceTimersByTimeAsync(10);
    /* A request still running keeps the pool, and nothing exits. */
    expect(said).toEqual(["stream ended", "goodbye", "listen closed"]);

    /* Next exits once its server has closed, after the last request. */
    nextExits(143);
    nextExits(143);
    await vi.advanceTimersByTimeAsync(10);
    expect(said).toEqual(["stream ended", "goodbye", "listen closed", "pool closed", "exit 143"]);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(exit.mock.calls[0]).toEqual([143]);
  });

  it("keeps the pool open for a goodbye still being written when Next exits", async () => {
    vi.useFakeTimers();
    const said: string[] = [];
    let written = () => {};
    holdStream(() => {
      said.push("stream ended");
      owe(new Promise<void>((resolve) => (written = resolve)).then(() => said.push("goodbye")));
    });
    const signals = new Map<string, () => void>();
    const exit = vi.fn((code: number) => said.push(`exit ${code}`));
    let nextExits: (code: number) => void = () => {};
    onStop((signal, listener) => signals.set(signal, listener), exit, {
      deadlineMs: 5_000,
      closeListen: async () => said.push("listen closed"),
      closePool: async () => said.push("pool closed"),
      beforeExit: (last) => (nextExits = last),
    });

    signals.get("SIGTERM")!();
    /* Next's server closed before the goodbye was written. */
    nextExits(143);
    await vi.advanceTimersByTimeAsync(10);
    expect(said).toEqual(["stream ended"]);
    written();
    await vi.advanceTimersByTimeAsync(10);
    expect(said).toEqual(["stream ended", "goodbye", "listen closed", "pool closed", "exit 143"]);
  });

  it("a stream held once the stop began is ended at once", () => {
    endStreams();
    const end = vi.fn();
    holdStream(end);
    expect(end).toHaveBeenCalledTimes(1);
    expect(endStreams()).toBe(0);
  });
});
