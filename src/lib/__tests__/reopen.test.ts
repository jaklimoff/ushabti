import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { backoff, HIDDEN_GIVE_BACK_MS, keepOpen, type Seen } from "../reopen";

type Fake = {
  url: string;
  readyState: number;
  closed: boolean;
  listeners: Record<string, (() => void)[]>;
  addEventListener: (kind: string, listener: () => void) => void;
  close: () => void;
  fire: (kind: string) => void;
};

function fake(url: string): Fake {
  const source: Fake = {
    url,
    readyState: 1,
    closed: false,
    listeners: {},
    addEventListener(kind, listener) {
      (source.listeners[kind] ??= []).push(listener);
    },
    close() {
      source.closed = true;
      source.readyState = 2;
    },
    fire(kind) {
      for (const listener of source.listeners[kind] ?? []) listener();
    },
  };
  return source;
}

describe("backoff", () => {
  it("grows, is capped, and lands between half and the whole step", () => {
    expect(backoff(0, () => 0)).toBe(1_000);
    expect(backoff(0, () => 1)).toBe(2_000);
    expect(backoff(1, () => 1)).toBe(4_000);
    expect(backoff(3, () => 1)).toBe(16_000);
    expect(backoff(10, () => 1)).toBe(30_000);
    expect(backoff(10, () => 0)).toBe(15_000);
  });
});

describe("keepOpen", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("opens a new source after one is closed for good, and lends it before letting the old go", () => {
    const opened: Fake[] = [];
    const said: string[] = [];
    const stop = keepOpen(
      () => {
        const source = fake(`s${opened.length}`);
        opened.push(source);
        return source as unknown as EventSource;
      },
      (source) => {
        said.push(`attach ${source.url}`);
        return () => said.push(`detach ${source.url}`);
      },
    );
    expect(opened).toHaveLength(1);

    /* A source trying again by itself is left to it. */
    opened[0].readyState = 0;
    opened[0].fire("error");
    vi.advanceTimersByTime(60_000);
    expect(opened).toHaveLength(1);

    opened[0].readyState = 2;
    opened[0].fire("error");
    opened[0].fire("error");
    vi.advanceTimersByTime(999);
    expect(opened).toHaveLength(1);
    vi.advanceTimersByTime(1_001);
    expect(opened).toHaveLength(2);
    expect(said).toEqual(["attach s0", "attach s1", "detach s0"]);

    stop();
    expect(said.at(-1)).toBe("detach s1");
    expect(opened[1].closed).toBe(true);
  });

  it("waits longer each time, and starts over once a source says ready", () => {
    const opened: Fake[] = [];
    vi.spyOn(Math, "random").mockReturnValue(1);
    const stop = keepOpen(
      () => {
        const source = fake(`s${opened.length}`);
        opened.push(source);
        return source as unknown as EventSource;
      },
      () => () => {},
    );
    const fail = () => {
      const last = opened.at(-1)!;
      last.readyState = 2;
      last.fire("error");
    };
    fail();
    vi.advanceTimersByTime(2_000);
    expect(opened).toHaveLength(2);
    fail();
    vi.advanceTimersByTime(2_000);
    expect(opened).toHaveLength(2);
    vi.advanceTimersByTime(2_000);
    expect(opened).toHaveLength(3);

    opened[2].fire("ready");
    fail();
    vi.advanceTimersByTime(2_000);
    expect(opened).toHaveLength(4);

    stop();
    fail();
    vi.advanceTimersByTime(60_000);
    expect(opened).toHaveLength(4);
    vi.restoreAllMocks();
  });

  /* A tab whose visibility the test sets, and that rings as a document does. */
  const tab = (hidden: boolean) => {
    const heard = new Set<() => void>();
    const seen: Seen = {
      hidden: () => hidden,
      listen(changed) {
        heard.add(changed);
        return () => heard.delete(changed);
      },
    };
    const set = (now: boolean) => {
      hidden = now;
      for (const changed of heard) changed();
    };
    return { seen, set, heard };
  };

  const opening = (seen: Seen) => {
    const opened: Fake[] = [];
    const said: string[] = [];
    const stop = keepOpen(
      () => {
        const source = fake(`s${opened.length}`);
        opened.push(source);
        return source as unknown as EventSource;
      },
      (source) => {
        said.push(`attach ${source.url}`);
        return () => said.push(`detach ${source.url}`);
      },
      { seen, away: () => said.push("away") },
    );
    const open = () => opened.filter((s) => !s.closed).map((s) => s.url);
    return { opened, said, stop, open };
  };

  it("gives the stream back after ten seconds hidden, and opens one at once when shown", () => {
    const { seen, set } = tab(false);
    const { opened, said, stop, open } = opening(seen);
    expect(open()).toEqual(["s0"]);

    set(true);
    vi.advanceTimersByTime(HIDDEN_GIVE_BACK_MS - 1);
    expect(open()).toEqual(["s0"]);
    vi.advanceTimersByTime(1);
    expect(open()).toEqual([]);
    /* The closed source stays attached, as after an error, so a page that
       lent it lends nothing else until the next one. */
    expect(said).toEqual(["attach s0", "away"]);

    vi.advanceTimersByTime(600_000);
    expect(opened).toHaveLength(1);

    set(false);
    expect(open()).toEqual(["s1"]);
    expect(said).toEqual(["attach s0", "away", "attach s1", "detach s0"]);
    stop();
  });

  it("keeps the stream of a tab shown again within ten seconds, and opens no other", () => {
    const { seen, set } = tab(false);
    const { opened, said, stop } = opening(seen);
    set(true);
    vi.advanceTimersByTime(HIDDEN_GIVE_BACK_MS - 1_000);
    set(false);
    vi.advanceTimersByTime(600_000);
    expect(opened).toHaveLength(1);
    expect(opened[0].closed).toBe(false);
    expect(said).toEqual(["attach s0"]);

    /* Hidden again: the ten seconds count from the start. */
    set(true);
    vi.advanceTimersByTime(HIDDEN_GIVE_BACK_MS - 1);
    expect(opened[0].closed).toBe(false);
    vi.advanceTimersByTime(1);
    expect(opened[0].closed).toBe(true);
    stop();
  });

  it("opens nothing for a tab that is hidden from the start until it is shown", () => {
    const { seen, set } = tab(true);
    const { opened, said, stop, open } = opening(seen);
    expect(opened).toHaveLength(0);
    expect(said).toEqual(["away"]);
    vi.advanceTimersByTime(600_000);
    expect(opened).toHaveLength(0);

    set(false);
    expect(open()).toEqual(["s0"]);
    /* Shown twice is still one stream. */
    set(false);
    expect(opened).toHaveLength(1);
    stop();
  });

  it("opens nothing after an error while the tab is hidden", () => {
    const { seen, set } = tab(false);
    const { opened, said, stop, open } = opening(seen);
    set(true);
    /* Closed for good while still in its ten seconds: the try finds it hidden. */
    opened[0].readyState = 2;
    opened[0].fire("error");
    vi.advanceTimersByTime(600_000);
    expect(opened).toHaveLength(1);
    expect(said).toEqual(["attach s0", "away"]);

    /* An error of a source that was given back tries nothing either. */
    opened[0].fire("error");
    vi.advanceTimersByTime(600_000);
    expect(opened).toHaveLength(1);

    set(false);
    expect(open()).toEqual(["s1"]);
    stop();
  });

  it("drops a try that waits when the tab gives its stream back", () => {
    const { seen, set } = tab(false);
    const { opened, stop, open } = opening(seen);
    vi.spyOn(Math, "random").mockReturnValue(1);
    opened[0].readyState = 2;
    opened[0].fire("error");
    vi.advanceTimersByTime(1_000);
    set(true);
    vi.advanceTimersByTime(600_000);
    expect(opened).toHaveLength(1);
    set(false);
    expect(open()).toEqual(["s1"]);
    vi.advanceTimersByTime(600_000);
    expect(opened).toHaveLength(2);
    vi.restoreAllMocks();
    stop();
  });

  it("hears the tab no more once it is stopped", () => {
    const { seen, set, heard } = tab(false);
    const { opened, stop } = opening(seen);
    stop();
    expect(heard.size).toBe(0);
    set(true);
    set(false);
    expect(opened).toHaveLength(1);
  });
});
