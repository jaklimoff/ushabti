import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/db", () => import("@/test/db"));
vi.mock("next/headers", () => import("@/test/headers"));

/* The hub is tested on its own in `events-hub.test.ts`. Here it only counts
   who is subscribed, and can hold a subscribe open to cancel during it. */
const hub = vi.hoisted(() => ({
  live: new Set<object>(),
  gate: null as Promise<void> | null,
  refuse: false,
}));
vi.mock("@/lib/events", () => ({
  isPresence: (event: { kind?: string }) => event.kind === "presence",
  publish: async () => undefined,
  subscribe: async () => {
    if (hub.gate) await hub.gate;
    if (hub.refuse) throw new Error("the hub refused");
    const mine = {};
    hub.live.add(mine);
    return () => hub.live.delete(mine);
  },
}));
vi.mock("@/lib/ask-sender", () => ({ kickAskMail: () => undefined, LOOK_EVERY_MS: 10_000 }));
/* The socket is `webhook-post.test.ts`. Here a send is a call that answers. */
const post = vi.hoisted(() => ({ sent: [] as string[] }));
vi.mock("@/lib/webhook-post", async (original) => ({
  ...(await original<typeof import("@/lib/webhook-post")>()),
  postWebhook: async (url: string) => {
    post.sent.push(url);
    return 200;
  },
}));

const { and, eq } = await import("drizzle-orm");
const { db } = await import("@/db");
const { agentTokens, projectMembers, sessions, webhookDeliveries, webhooks } =
  await import("@/db/schema");
const { requests } = await import("@/test/headers");
const { agent, join, person, project } = await import("@/test/route");
const { LISTEN_TOUCH_MS } = await import("@/lib/presence");
const { endStreams, heldStreams } = await import("@/lib/shutdown");
const { followMemberships } = await import("@/lib/following");
const projectStream = await import("@/app/api/projects/[projectId]/stream/route");
const homeStream = await import("@/app/api/home/stream/route");

type Caller = { headers: Record<string, string> };

/** Opens a stream as `who`, with a signal the test can abort. */
async function open(who: Caller, projectId?: string) {
  const abort = new AbortController();
  const path = projectId ? `/api/projects/${projectId}/stream` : "/api/home/stream";
  const req = new Request(new URL(path, "http://localhost"), {
    headers: who.headers,
    signal: abort.signal,
  });
  const res = await requests.run(req, () =>
    projectId
      ? projectStream.GET(req, { params: Promise.resolve({ projectId }) })
      : homeStream.GET(req),
  );
  expect(res.status).toBe(200);
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let seen = "";
  return {
    abort,
    reader,
    /** Reads until `text` has come, or the stream ends. True when it came. */
    async until(text: string): Promise<boolean> {
      while (!seen.includes(text)) {
        const { done, value } = await reader.read();
        if (done) return false;
        seen += decoder.decode(value);
      }
      seen = seen.slice(seen.indexOf(text) + text.length);
      return true;
    },
    /** Reads to the end, and says whether it ended. */
    async ended(): Promise<boolean> {
      for (;;) {
        const { done } = await reader.read();
        if (done) return true;
      }
    },
  };
}

beforeEach(() => {
  hub.live.clear();
  hub.gate = null;
  hub.refuse = false;
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
});
afterEach(() => vi.useRealTimers());

describe("an open stream after its access is gone", () => {
  it("closes a removed member's board stream within one ping, and keeps the owner's", async () => {
    const owner = await person("Owner");
    const member = await person("Member");
    const p = await project(owner);
    await join(p.id, member, "member");

    const theirs = await open(member, p.id);
    const mine = await open(owner, p.id);
    expect(await theirs.until("event: ready")).toBe(true);
    expect(await mine.until("event: ready")).toBe(true);

    await db
      .delete(projectMembers)
      .where(and(eq(projectMembers.projectId, p.id), eq(projectMembers.userId, member.id)));
    vi.advanceTimersByTime(LISTEN_TOUCH_MS);

    expect(await theirs.ended()).toBe(true);
    expect(await mine.until(": ping")).toBe(true);
    /* Only the owner's subscriptions are left. */
    expect(hub.live.size).toBeGreaterThan(0);
    mine.abort.abort();
    await vi.waitFor(() => expect(hub.live.size).toBe(0));
    expect(vi.getTimerCount()).toBe(0);
  });

  it("closes an agent's stream once its token is revoked", async () => {
    const owner = await person("Owner");
    const p = await project(owner);
    const bot = await agent(owner, p.id);

    const stream = await open(bot.caller, p.id);
    expect(await stream.until("event: ready")).toBe(true);

    await db
      .update(agentTokens)
      .set({ revokedAt: new Date() })
      .where(eq(agentTokens.id, bot.tokenId));
    vi.advanceTimersByTime(LISTEN_TOUCH_MS);

    expect(await stream.ended()).toBe(true);
    expect(hub.live.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("closes Home's stream once the session has ended", async () => {
    const owner = await person("Owner");
    await project(owner);
    const stream = await open(owner);
    expect(await stream.until("event: ready")).toBe(true);
    expect(hub.live.size).toBe(1);

    await db.delete(sessions).where(eq(sessions.userId, owner.id));
    vi.advanceTimersByTime(LISTEN_TOUCH_MS);

    expect(await stream.ended()).toBe(true);
    expect(hub.live.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("a stream held on a quiet board", () => {
  it("sends a failed delivery again when its time comes, with no other request", async () => {
    vi.stubEnv("USHABTI_WEBHOOK_PRIVATE", "1");
    post.sent = [];
    const owner = await person("Owner");
    const p = await project(owner);
    const bot = await agent(owner, p.id);
    const [hook] = await db
      .insert(webhooks)
      .values({ projectId: p.id, url: "https://quiet.example.com/hook", secret: "s", prefix: "s" })
      .returning();
    // It failed once and its retry fell due a moment ago.
    const [row] = await db
      .insert(webhookDeliveries)
      .values({
        webhookId: hook.id,
        body: { delivery: "d", kind: "test" },
        tries: 1,
        code: 500,
        nextTryAt: new Date(Date.now() - 1000),
      })
      .returning();
    /* The look is throttled across the process; an earlier one must not hide
       this one. */
    (globalThis as { __ushabtiLookedAt?: number }).__ushabtiLookedAt = 0;

    const stream = await open(bot.caller, p.id);
    expect(await stream.until("event: ready")).toBe(true);
    expect(post.sent).toEqual([]);

    vi.advanceTimersByTime(LISTEN_TOUCH_MS);
    await vi.waitFor(async () => {
      const [after] = await db
        .select()
        .from(webhookDeliveries)
        .where(eq(webhookDeliveries.id, row.id));
      expect(after.deliveredAt).toBeInstanceOf(Date);
    });
    expect(post.sent).toEqual(["https://quiet.example.com/hook"]);
    stream.abort.abort();
    vi.unstubAllEnvs();
  });
});

describe("a stream cancelled while it starts", () => {
  function held() {
    let let_go = () => {};
    hub.gate = new Promise<void>((resolve) => (let_go = resolve));
    return () => let_go();
  }

  it("leaves no subscription and no timer when cancelled during the subscribe", async () => {
    const owner = await person("Owner");
    const p = await project(owner);
    await project(owner);
    const go = held();
    const stream = await open(owner, p.id);
    await stream.reader.cancel();
    go();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(hub.live.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("leaves nothing behind when aborted during the subscribe", async () => {
    const owner = await person("Owner");
    const p = await project(owner);
    await project(owner);
    const go = held();
    const stream = await open(owner, p.id);
    stream.abort.abort();
    go();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(hub.live.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("leaves nothing behind when Home's stream is aborted while it follows", async () => {
    const owner = await person("Owner");
    await project(owner);
    await project(owner);
    const go = held();
    const stream = await open(owner);
    stream.abort.abort();
    go();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(hub.live.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("a stream that is refused", () => {
  it("keeps Retry-After on a 429, on the board's stream and on Home's", async () => {
    const owner = await person("Owner");
    const p = await project(owner);
    const { limiter, tokenByAddress, TRIES } = await import("@/lib/rate-limit");
    const from = "203.0.113.77";
    for (let i = 0; i < TRIES; i += 1) limiter.hit(tokenByAddress(from));
    const headers = {
      authorization: "Bearer ush_nothing-was-made-with-this",
      "x-forwarded-for": from,
    };
    for (const path of [`/api/projects/${p.id}/stream`, "/api/home/stream"]) {
      const req = new Request(new URL(path, "http://localhost"), { headers });
      const res = await requests.run(req, () =>
        path.startsWith("/api/projects")
          ? projectStream.GET(req, { params: Promise.resolve({ projectId: p.id }) })
          : homeStream.GET(req),
      );
      expect(res.status).toBe(429);
      expect(Number(res.headers.get("Retry-After"))).toBeGreaterThan(0);
    }
    limiter.clear(tokenByAddress(from));
  });
});

describe("a stream whose setup throws", () => {
  it("leaves no heartbeat and no shutdown hold, on the board's stream and on Home's", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const owner = await person("Owner");
    const p = await project(owner);
    await project(owner);
    hub.refuse = true;
    for (const id of [p.id, undefined]) {
      const stream = await open(owner, id);
      expect(await stream.ended()).toBe(true);
      expect(heldStreams()).toBe(0);
      expect(vi.getTimerCount()).toBe(0);
      expect(hub.live.size).toBe(0);
    }
    vi.restoreAllMocks();
  });
});

describe("two follows that overlap", () => {
  it("leave one listener for each project", async () => {
    const owner = await person("Owner");
    await project(owner);
    await project(owner);
    let go = () => {};
    hub.gate = new Promise<void>((resolve) => (go = resolve));
    const follows = followMemberships(owner.id, () => undefined);
    const first = follows.follow();
    const second = follows.follow();
    /* Both have read the memberships and wait on their subscribe, if they can. */
    await new Promise((resolve) => setTimeout(resolve, 50));
    go();
    await Promise.all([first, second]);
    expect(hub.live.size).toBe(2);
    follows.close();
    expect(hub.live.size).toBe(0);
  });
});

/* Last in the file: a stop holds for the rest of the process. */
describe("a stream that passes its guard after the stop began", () => {
  it("is refused, on the board's stream and on Home's", async () => {
    const owner = await person("Owner");
    const p = await project(owner);
    for (const path of [`/api/projects/${p.id}/stream`, "/api/home/stream"]) {
      const req = new Request(new URL(path, "http://localhost"), { headers: owner.headers });
      const answer = requests.run(req, () =>
        path.startsWith("/api/projects")
          ? projectStream.GET(req, { params: Promise.resolve({ projectId: p.id }) })
          : homeStream.GET(req),
      );
      /* The guard is out: the stop comes now. */
      endStreams();
      const res = await answer;
      expect(res.status).toBe(503);
    }
    expect(heldStreams()).toBe(0);
  });
});
