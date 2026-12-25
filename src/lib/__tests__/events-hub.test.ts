import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/db", () => ({ pool: { query: async () => undefined } }));

const { makeHub, PROBE_EVERY_MS, PROBE_WAIT_MS, RETRY_FIRST_MS, RETRY_MAX_MS } =
  await import("@/lib/events");
const { TIMEOUTS } = await import("@/db/timeouts");
type Listener = Parameters<ReturnType<typeof makeHub>["subscribe"]>[1];

/** A LISTEN connection the test drops and refuses at will. */
class FakeClient {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- one map holds both kinds of handler.
  handlers = new Map<string, ((msg?: any) => void)[]>();
  ended = false;
  private cut: ((err: Error) => void) | null = null;
  constructor(
    private refuse: boolean,
    private hang = false,
    /** A hung connect that rejects once the client is ended, as pg's does. */
    private cutOnEnd = false,
  ) {}
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- as the map above.
  on(event: string, fn: (msg?: any) => void) {
    this.handlers.set(event, [...(this.handlers.get(event) ?? []), fn]);
    return this;
  }
  emit(event: string, msg?: unknown) {
    for (const fn of this.handlers.get(event) ?? []) fn(msg);
  }
  async connect() {
    if (this.cutOnEnd) return new Promise<void>((_, fail) => (this.cut = fail));
    if (this.hang) return new Promise(() => {});
    if (this.refuse) throw new Error("connection refused");
  }
  /** A connection that died without a reset: it answers nothing. */
  silent = false;
  async query(sql?: string) {
    if (this.silent && sql === "SELECT 1") return new Promise(() => {});
  }
  async end() {
    this.ended = true;
    this.cut?.(new Error("Connection terminated"));
  }
  say(event: object) {
    this.emit("notification", { payload: JSON.stringify(event) });
  }
}

function setUp() {
  const clients: FakeClient[] = [];
  const state = { refuse: false, hang: false, cutOnEnd: false };
  const hub = makeHub(() => {
    const client = new FakeClient(state.refuse, state.hang, state.cutOnEnd);
    clients.push(client);
    return client;
  });
  return { hub, clients, state, last: () => clients[clients.length - 1] };
}

const heard = () => vi.fn<Listener>();

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the LISTEN hub", () => {
  it("connects once and hands each project only its own events", async () => {
    const { hub, clients } = setUp();
    const a = heard();
    const b = heard();
    await hub.subscribe("p1", a);
    await hub.subscribe("p2", b);
    expect(clients).toHaveLength(1);
    expect(hub.listening()).toBe(true);

    clients[0].say({ projectId: "p1", scope: "task", taskId: "t" });
    expect(a).toHaveBeenCalledWith({ projectId: "p1", scope: "task", taskId: "t" });
    expect(b).not.toHaveBeenCalled();
  });

  it("closes a dropped client, connects again, and rings every project once", async () => {
    const { hub, clients, last } = setUp();
    const a = heard();
    const b = heard();
    await hub.subscribe("p1", a);
    await hub.subscribe("p2", b);

    clients[0].emit("error");
    clients[0].emit("end");
    expect(clients[0].ended).toBe(true);
    expect(hub.listening()).toBe(false);

    await vi.advanceTimersByTimeAsync(RETRY_FIRST_MS);
    expect(clients).toHaveLength(2);
    expect(hub.listening()).toBe(true);
    expect(a).toHaveBeenCalledTimes(1);
    expect(a).toHaveBeenCalledWith({ projectId: "p1", scope: "board" });
    expect(b).toHaveBeenCalledWith({ projectId: "p2", scope: "board" });

    last().say({ projectId: "p1", scope: "board" });
    expect(a).toHaveBeenCalledTimes(2);
  });

  it("waits longer after each failure, and rings once it is back", async () => {
    const { hub, clients, state } = setUp();
    const a = heard();
    await hub.subscribe("p1", a);
    state.refuse = true;
    clients[0].emit("end");

    await vi.advanceTimersByTimeAsync(RETRY_FIRST_MS);
    expect(clients).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(RETRY_FIRST_MS * 2 - 1);
    expect(clients).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(clients).toHaveLength(3);
    expect(a).not.toHaveBeenCalled();

    state.refuse = false;
    await vi.advanceTimersByTimeAsync(RETRY_MAX_MS);
    expect(hub.listening()).toBe(true);
    expect(a).toHaveBeenCalledTimes(1);
  });

  it("stops trying once nobody listens", async () => {
    const { hub, clients } = setUp();
    const off = await hub.subscribe("p1", heard());
    off();
    clients[0].emit("end");
    await vi.advanceTimersByTimeAsync(RETRY_MAX_MS * 2);
    expect(clients).toHaveLength(1);
  });

  it("does not let a late end from an old client touch the new one", async () => {
    const { hub, clients } = setUp();
    const a = heard();
    await hub.subscribe("p1", a);
    clients[0].emit("error");
    await vi.advanceTimersByTimeAsync(RETRY_FIRST_MS);
    expect(hub.listening()).toBe(true);

    clients[0].emit("end");
    clients[0].say({ projectId: "p1", scope: "task" });
    expect(hub.listening()).toBe(true);
    await vi.advanceTimersByTimeAsync(RETRY_MAX_MS);
    expect(clients).toHaveLength(2);
    expect(a).toHaveBeenCalledTimes(1);
  });

  it("subscribes a stream whose first connect fails, and rings it when LISTEN comes", async () => {
    const { hub, clients, state } = setUp();
    state.refuse = true;
    const a = heard();
    await hub.subscribe("p1", a);
    expect(hub.listening()).toBe(false);

    state.refuse = false;
    await vi.advanceTimersByTimeAsync(RETRY_FIRST_MS);
    expect(clients).toHaveLength(2);
    expect(a).toHaveBeenCalledWith({ projectId: "p1", scope: "board" });
  });

  it("leaves a stream waiting no longer than the connect timeout when connect hangs", async () => {
    const { hub, clients, state } = setUp();
    state.hang = true;
    let subscribed = false;
    void hub.subscribe("p1", heard()).then(() => (subscribed = true));

    await vi.advanceTimersByTimeAsync(TIMEOUTS.connectMs - 1);
    expect(subscribed).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(subscribed).toBe(true);
    expect(hub.listening()).toBe(false);
    expect(clients[0].ended).toBe(true);
  });

  it("leaves no rejection unheard when the end cuts a hung connect, and tries again", async () => {
    const { hub, clients, state } = setUp();
    state.cutOnEnd = true;
    const unheard: unknown[] = [];
    const hear = (reason: unknown) => unheard.push(reason);
    process.on("unhandledRejection", hear);
    try {
      void hub.subscribe("p1", heard());
      await vi.advanceTimersByTimeAsync(TIMEOUTS.connectMs);
      expect(clients[0].ended).toBe(true);
      state.cutOnEnd = false;
      await vi.advanceTimersByTimeAsync(RETRY_FIRST_MS);
      expect(clients).toHaveLength(2);
      expect(hub.listening()).toBe(true);
      // The race listens to the connect it left behind. An unheard
      // rejection would be reported on a later turn of the loop.
      vi.useRealTimers();
      await new Promise((done) => setTimeout(done, 20));
      expect(unheard).toEqual([]);
    } finally {
      process.off("unhandledRejection", hear);
    }
  });

  it("replaces a connection that no longer answers within two minutes, and says it does not listen meanwhile", async () => {
    const { hub, clients } = setUp();
    const a = heard();
    await hub.subscribe("p1", a);

    /* A connection that answers keeps its place, probe after probe. */
    await vi.advanceTimersByTimeAsync(PROBE_EVERY_MS * 3);
    expect(clients).toHaveLength(1);

    clients[0].silent = true;
    const since = Date.now();
    await vi.advanceTimersByTimeAsync(PROBE_EVERY_MS + PROBE_WAIT_MS - 1);
    expect(hub.listening()).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(hub.listening()).toBe(false);
    expect(clients[0].ended).toBe(true);

    await vi.advanceTimersByTimeAsync(RETRY_FIRST_MS);
    expect(clients).toHaveLength(2);
    expect(hub.listening()).toBe(true);
    expect(a).toHaveBeenCalledWith({ projectId: "p1", scope: "board" });
    expect(Date.now() - since).toBeLessThan(120_000);
  });

  it("ends its connection on close and makes no other", async () => {
    const { hub, clients } = setUp();
    await hub.subscribe("p1", heard());
    await hub.close();
    expect(clients[0].ended).toBe(true);
    expect(hub.listening()).toBe(false);
    clients[0].emit("end");
    await vi.advanceTimersByTimeAsync(RETRY_MAX_MS * 2);
    expect(clients).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});
