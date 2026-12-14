import { PGlite } from "@electric-sql/pglite";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/db", () => import("@/test/db"));
vi.mock("next/headers", () => import("@/test/headers"));
/* The hub is `events-hub.test.ts`; here a subscribe asks the database nothing. */
vi.mock("@/lib/events", () => ({
  isPresence: () => false,
  publish: async () => undefined,
  subscribe: async () => () => undefined,
}));

const { and, eq } = await import("drizzle-orm");
const { db } = await import("@/db");
const { agentTokens, projectMembers, sessions } = await import("@/db/schema");
const { agent, join, person, project } = await import("@/test/route");
const { stillAllowed, stillListening } = await import("@/lib/stream-access");
const { followMemberships } = await import("@/lib/following");

/* Every statement that reaches Postgres, counted where it is sent. */
function counting() {
  const spy = vi.spyOn(PGlite.prototype, "query");
  return {
    get count() {
      return spy.mock.calls.length;
    },
    stop: () => spy.mockRestore(),
  };
}
afterEach(() => vi.restoreAllMocks());

const long = new Date("2026-01-01T00:00:00Z");

async function listeningAt(tokenId: string) {
  const [row] = await db
    .select({ at: agentTokens.listeningAt })
    .from(agentTokens)
    .where(eq(agentTokens.id, tokenId));
  return row.at;
}

async function botOnBoard() {
  const owner = await person("Owner");
  const p = await project(owner);
  const bot = await agent(owner, p.id);
  const holder = {
    userId: bot.id,
    sessionId: null,
    agentTokenId: bot.tokenId,
    personalTokenId: null,
  };
  await db.update(agentTokens).set({ listeningAt: long }).where(eq(agentTokens.id, bot.tokenId));
  return { p, bot, holder };
}

describe("one ping of a stream", () => {
  it("is one statement for an agent, and touches its lease", async () => {
    const { p, bot, holder } = await botOnBoard();
    const statements = counting();
    expect(await stillListening(holder, p.id)).toBe(true);
    expect(statements.count).toBe(1);
    statements.stop();
    expect((await listeningAt(bot.tokenId))!.getTime()).toBeGreaterThan(long.getTime());
  });

  it("is at most two statements for a person on a board", async () => {
    const owner = await person("Owner");
    const p = await project(owner);
    /* A second board, so the follow has a project to keep. */
    await project(owner);
    const [session] = await db
      .select({ id: sessions.id })
      .from(sessions)
      .where(eq(sessions.userId, owner.id));
    const holder = {
      userId: owner.id,
      sessionId: session.id,
      agentTokenId: null,
      personalTokenId: null,
    };
    const follows = followMemberships(owner.id, () => undefined, p.id);
    await follows.follow();

    const statements = counting();
    expect(await stillAllowed(holder, p.id)).toBe(true);
    expect(await follows.follow()).toBeNull();
    expect(statements.count).toBe(2);
    statements.stop();
    follows.close();
  });

  it("says no for a revoked token, and leaves its lease alone", async () => {
    const { p, bot, holder } = await botOnBoard();
    await db
      .update(agentTokens)
      .set({ revokedAt: new Date() })
      .where(eq(agentTokens.id, bot.tokenId));
    expect(await stillListening(holder, p.id)).toBe(false);
    expect(await listeningAt(bot.tokenId)).toEqual(long);
  });

  it("says no for an agent taken off the board, and leaves its lease alone", async () => {
    const { p, bot, holder } = await botOnBoard();
    await db
      .delete(projectMembers)
      .where(and(eq(projectMembers.projectId, p.id), eq(projectMembers.userId, bot.id)));
    expect(await stillListening(holder, p.id)).toBe(false);
    expect(await listeningAt(bot.tokenId)).toEqual(long);
  });

  it("says no for a person taken off the board, and for an ended session", async () => {
    const owner = await person("Owner");
    const member = await person("Member");
    const p = await project(owner);
    await join(p.id, member, "member");
    const [session] = await db
      .select({ id: sessions.id })
      .from(sessions)
      .where(eq(sessions.userId, member.id));
    const holder = {
      userId: member.id,
      sessionId: session.id,
      agentTokenId: null,
      personalTokenId: null,
    };
    expect(await stillAllowed(holder, p.id)).toBe(true);
    await db
      .delete(projectMembers)
      .where(and(eq(projectMembers.projectId, p.id), eq(projectMembers.userId, member.id)));
    expect(await stillAllowed(holder, p.id)).toBe(false);
    /* Without a project only the session counts, as Home's stream asks. */
    expect(await stillAllowed(holder)).toBe(true);
    await db.delete(sessions).where(eq(sessions.id, session.id));
    expect(await stillAllowed(holder)).toBe(false);
  });
});
