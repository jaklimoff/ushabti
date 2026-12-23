import { sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/*
 * The sender against Postgres: the claim is a statement, so only real SQL
 * can say whether a second drain finds a row that is out. PGlite is one
 * connection, so "two processes" is two drains with the process flag
 * cleared between them, which is what a second server is.
 */
vi.mock("server-only", () => ({}));
vi.mock("@/db", () => import("@/test/db"));
vi.mock("next/headers", () => import("@/test/headers"));

const post = vi.hoisted(() => ({
  send: (() => Promise.resolve(200)) as (url: string) => Promise<number>,
}));
vi.mock("@/lib/webhook-post", async (original) => ({
  ...(await original<typeof import("@/lib/webhook-post")>()),
  postWebhook: (url: string) => post.send(url),
}));
const mail = vi.hoisted(() => ({ sent: [] as { to: string; text: string }[] }));
vi.mock("@/lib/mail", async (original) => ({
  ...(await original<typeof import("@/lib/mail")>()),
  sendMail: async (m: { to: string; text: string }) => {
    mail.sent.push(m);
    return true;
  },
}));

const { db } = await import("@/db");
const { agentRuns, webhookDeliveries, webhooks } = await import("@/db/schema");
const { person, project, task } = await import("@/test/route");
const { CLAIM_MS, drainWebhooks, STOPPED_WHILE_SENDING } = await import("@/lib/webhooks");
const { startDueLook } = await import("@/lib/due-look");
const { MAX_TRIES } = await import("@/lib/webhook-delivery");
const { eq } = await import("drizzle-orm");

const sender = globalThis as unknown as {
  __ushabtiDraining?: boolean;
  __ushabtiKicked?: boolean;
  __ushabtiLookedAt?: number;
  __ushabtiAskedAt?: number;
};

const owner = await person("Ann");
const board = await project(owner);

/** One webhook with one delivery due now, or as `due` says. */
async function queued(due: Partial<typeof webhookDeliveries.$inferInsert> = {}) {
  const [hook] = await db
    .insert(webhooks)
    .values({
      projectId: board.id,
      url: `https://hook-${Math.random().toString(36).slice(2)}.example.com/in`,
      secret: "ushs_secret",
      prefix: "ushs_sec",
    })
    .returning({ id: webhooks.id, url: webhooks.url });
  const [row] = await db
    .insert(webhookDeliveries)
    .values({ webhookId: hook.id, body: { kind: "test" }, nextTryAt: new Date(), ...due })
    .returning({ id: webhookDeliveries.id });
  return { id: row.id, url: hook.url };
}

async function rowOf(id: string) {
  const [row] = await db.select().from(webhookDeliveries).where(eq(webhookDeliveries.id, id));
  return row;
}

/** Calls of the receiver, by URL. */
let calls: string[] = [];

beforeEach(async () => {
  vi.stubEnv("USHABTI_WEBHOOK_PRIVATE", "1");
  sender.__ushabtiDraining = false;
  sender.__ushabtiKicked = false;
  sender.__ushabtiLookedAt = 0;
  sender.__ushabtiAskedAt = 0;
  calls = [];
  post.send = async (url) => {
    calls.push(url);
    return 200;
  };
  // Nothing from an earlier test is due in this one.
  await db.update(webhookDeliveries).set({ nextTryAt: null });
});

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await db.execute(sql`drop trigger if exists answer_fails on webhook_deliveries`);
});

describe("a delivery whose answer cannot be written", () => {
  it("is sent once in the drain, and the failure is logged", async () => {
    const hook = await queued();
    /* Every write of an answer fails, a failure's as well as a success's;
       the claim, which counts a try, goes through. */
    await db.execute(sql`
      create or replace function fail_answer() returns trigger language plpgsql as $$
      begin
        raise exception 'the answer cannot be written';
      end $$`);
    await db.execute(sql`
      create trigger answer_fails before update on webhook_deliveries
      for each row when (new.tries = old.tries) execute function fail_answer()`);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});

    const started = Date.now();
    await drainWebhooks();

    expect(calls).toEqual([hook.url]);
    const lines = error.mock.calls.map((c) => JSON.parse(c[0] as string));
    expect(lines).toContainEqual(
      expect.objectContaining({ level: "error", at: "webhooks", delivery: hook.id }),
    );
    /* The claim still holds it, so it is tried again once the claim runs
       out, and not before. */
    const row = await rowOf(hook.id);
    expect(row.tries).toBe(1);
    expect(row.deliveredAt).toBeNull();
    expect(row.nextTryAt!.getTime()).toBeGreaterThanOrEqual(started + CLAIM_MS - 1000);
  });
});

describe("two drains at once", () => {
  it("send one delivery once", async () => {
    const hook = await queued();
    let release = () => {};
    post.send = (url) => {
      calls.push(url);
      return new Promise((done) => (release = () => done(200)));
    };

    const first = drainWebhooks();
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    // A second server: its own flag is down.
    sender.__ushabtiDraining = false;
    await drainWebhooks();
    expect(calls).toHaveLength(1);

    release();
    await first;
    expect(calls).toEqual([hook.url]);
    const row = await rowOf(hook.id);
    expect(row.tries).toBe(1);
    expect(row.deliveredAt).toBeInstanceOf(Date);
  });
});

describe("a delivery whose server died while it sent", () => {
  it("is tried again once its claim runs out", async () => {
    // Claimed once, and the claim ran out a minute ago.
    const hook = await queued({ tries: 1, nextTryAt: new Date(Date.now() - 60_000) });
    await drainWebhooks();
    expect(calls).toEqual([hook.url]);
    const row = await rowOf(hook.id);
    expect(row.tries).toBe(2);
    expect(row.deliveredAt).toBeInstanceOf(Date);
  });

  it("is over, and says why, when that was its last try", async () => {
    const hook = await queued({ tries: MAX_TRIES, nextTryAt: new Date(Date.now() - 60_000) });
    await drainWebhooks();
    expect(calls).toEqual([]);
    const row = await rowOf(hook.id);
    expect(row.nextTryAt).toBeNull();
    expect(row.error).toBe(STOPPED_WHILE_SENDING);
  });
});

describe("with no board open", () => {
  it("a due webhook retry goes out on the server's own look", async () => {
    // A first try failed a minute ago, and its retry is due now.
    const hook = await queued({ tries: 1, code: 503, nextTryAt: new Date(Date.now() - 1000) });
    const stop = startDueLook(50);
    try {
      await vi.waitFor(() => expect(calls).toEqual([hook.url]), { timeout: 3000 });
      await vi.waitFor(async () => expect((await rowOf(hook.id)).deliveredAt).toBeInstanceOf(Date));
    } finally {
      stop();
    }
  });

  it("the email about an unanswered question goes out after its 15 minutes", async () => {
    vi.stubEnv("SMTP_URL", "smtp://127.0.0.1:2525");
    vi.stubEnv("MAIL_FROM", "board@example.com");
    vi.stubEnv("USHABTI_URL", "https://tasks.example.com");
    const asked = await task(owner, board.id, "Pick a queue");
    const early = await task(owner, board.id, "Pick a cache");
    const [agent] = await db
      .execute<{ id: string }>(
        sql`
      insert into users (name, kind, color) values ('Builder', 'agent', '#888888') returning id`,
      )
      .then((r) => r.rows);
    const ask = (taskId: string, minutes: number) =>
      db.insert(agentRuns).values({
        projectId: board.id,
        taskId,
        agentId: agent.id,
        status: "waiting",
        step: "Which service owns the queue?",
        askedAt: new Date(Date.now() - minutes * 60_000),
      });
    await ask(asked.id, 16);
    // Asked ten minutes ago: not due yet.
    await ask(early.id, 10);

    const stop = startDueLook(50);
    try {
      await vi.waitFor(() => expect(mail.sent).toHaveLength(1), { timeout: 3000 });
      // Several more looks pass; nothing else is due.
      await new Promise((done) => setTimeout(done, 300));
    } finally {
      stop();
    }
    expect(mail.sent).toHaveLength(1);
    expect(mail.sent[0].to).toContain("@example.com");
    expect(mail.sent[0].text).toContain(asked.key);
  });
});
