import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { and, asc, eq, isNull, lt, ne, not, or, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  agentRunLog,
  agentRuns,
  agentTokens,
  personalTokens,
  projectMembers,
  users,
} from "@/db/schema";
import { HttpError } from "./auth";
import type { Tx } from "./queries";
import { readAgentActs } from "./roles";
import { ON_A_TASK_YOU_CAN_SEE } from "./run-visible";
import type { AgentDTO } from "./types";

/** Every agent token starts with this, so a leak is easy to search for. */
export const TOKEN_PREFIX = "ush_";

/**
 * Every personal token starts with this, so a scanner tells it apart from an
 * agent token and a reset link (`ushr_`).
 */
export const PERSONAL_PREFIX = "ushp_";

/** How much of the token the list shows. Enough to tell two of them apart. */
const VISIBLE = 8;

export type MintedToken = { token: string; hash: string; prefix: string };

/**
 * One maker for every secret this product hands out. A reset link asks for its
 * own prefix, `ushr_`, so that a leaked link and an agent token are told apart
 * at a glance in a log or by a secret scanner — and `bearerToken()` refuses a
 * reset token outright, because `ushr_` does not start with `ush_`.
 */
export function mintToken(prefix: string = TOKEN_PREFIX): MintedToken {
  const token = prefix + randomBytes(32).toString("base64url");
  return { token, hash: hashToken(token), prefix: token.slice(0, prefix.length + VISIBLE) };
}

/**
 * A token is high entropy random, so one round of SHA-256 is right here. A
 * password needs scrypt because a person picks it; this nobody guesses.
 */
export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/**
 * Reads an agent or a personal token out of an Authorization header. Null if
 * there is none, and for a reset link, which opens no request.
 */
export function bearerToken(header: string | null): string | null {
  if (!header) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  const token = match?.[1];
  if (!token || !(token.startsWith(TOKEN_PREFIX) || isPersonalToken(token))) return null;
  return token;
}

export function isPersonalToken(token: string): boolean {
  return token.startsWith(PERSONAL_PREFIX);
}

export type TokenHolder = {
  id: string;
  name: string;
  color: string;
  emoji: string | null;
  /** The one project this token opens. */
  projectId: string;
  tokenId: string;
};

/** Looks a live token up. Null if it is unknown, revoked, or not an agent. */
export async function holderOfToken(token: string): Promise<TokenHolder | null> {
  const [row] = await db
    .select({
      tokenId: agentTokens.id,
      projectId: agentTokens.projectId,
      lastUsedAt: agentTokens.lastUsedAt,
      id: users.id,
      name: users.name,
      color: users.color,
      emoji: users.avatarEmoji,
      kind: users.kind,
    })
    .from(agentTokens)
    .innerJoin(users, eq(users.id, agentTokens.agentId))
    .where(and(eq(agentTokens.hash, hashToken(token)), isNull(agentTokens.revokedAt)))
    .limit(1);

  if (!row || row.kind !== "agent") return null;
  /* The read already says when it was last used, so a fresh one costs no
     second round trip. */
  await touchLastUsed(agentTokens, row);
  return {
    id: row.id,
    name: row.name,
    color: row.color,
    emoji: row.emoji,
    projectId: row.projectId,
    tokenId: row.tokenId,
  };
}

/**
 * "Last used" only has to be right to the minute. Writing it on every call
 * would put one extra write in front of every request a token carries.
 */
const TOUCH_AFTER_MS = 60_000;

/** Stamps a token's "last used", for an agent's token and a person's alike. */
export async function touchLastUsed(
  table: typeof agentTokens | typeof personalTokens,
  row: { tokenId: string; lastUsedAt: Date | null },
): Promise<void> {
  if (row.lastUsedAt && Date.now() - row.lastUsedAt.getTime() < TOUCH_AFTER_MS) return;
  const stale = new Date(Date.now() - TOUCH_AFTER_MS);
  try {
    await db
      .update(table)
      .set({ lastUsedAt: new Date() })
      .where(
        and(eq(table.id, row.tokenId), or(isNull(table.lastUsedAt), lt(table.lastUsedAt, stale))),
      );
  } catch {
    // A missed timestamp must never fail the request that carried the token.
  }
}

/**
 * The stream calls this while an agent holds it open, and once more with
 * `false` when it closes. A clean close answers at once; a crash is answered
 * by the lease in `presence.ts`, which is why the column is a moment and not
 * a flag.
 */
export async function markListening(tokenId: string, listening: boolean): Promise<void> {
  try {
    await db
      .update(agentTokens)
      .set({ listeningAt: listening ? new Date() : null })
      .where(eq(agentTokens.id, tokenId));
  } catch {
    // Presence is a courtesy. It must never break the stream that carries it.
  }
}

/** Every agent of a project, with the tokens that are still live. */
export async function loadAgents(projectId: string): Promise<AgentDTO[]> {
  const [rows, tokenRows] = await Promise.all([
    db
      .select({
        id: users.id,
        name: users.name,
        color: users.color,
        emoji: users.avatarEmoji,
        createdAt: users.createdAt,
        acts: projectMembers.acts,
      })
      .from(projectMembers)
      .innerJoin(users, eq(users.id, projectMembers.userId))
      .where(and(eq(projectMembers.projectId, projectId), eq(users.kind, "agent")))
      .orderBy(asc(users.name)),
    db
      .select({
        id: agentTokens.id,
        agentId: agentTokens.agentId,
        name: agentTokens.name,
        prefix: agentTokens.prefix,
        createdAt: agentTokens.createdAt,
        lastUsedAt: agentTokens.lastUsedAt,
        listeningAt: agentTokens.listeningAt,
      })
      .from(agentTokens)
      .where(and(eq(agentTokens.projectId, projectId), isNull(agentTokens.revokedAt)))
      .orderBy(asc(agentTokens.createdAt)),
  ]);

  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    color: row.color,
    emoji: row.emoji,
    createdAt: row.createdAt.toISOString(),
    acts: readAgentActs(row.acts),
    tokens: tokenRows
      .filter((t) => t.agentId === row.id)
      .map((t) => ({
        id: t.id,
        name: t.name,
        prefix: t.prefix,
        createdAt: t.createdAt.toISOString(),
        lastUsedAt: t.lastUsedAt?.toISOString() ?? null,
        listeningAt: t.listeningAt?.toISOString() ?? null,
      })),
  }));
}

/**
 * A mention finds an agent by its name, in any case, so two agents of one
 * project never share one. Ask under the project lock, as the write that
 * follows has to see the same answer.
 */
export async function refuseTakenName(
  tx: Tx,
  projectId: string,
  name: string,
  except?: string,
): Promise<void> {
  const [taken] = await tx
    .select({ id: users.id })
    .from(projectMembers)
    .innerJoin(users, eq(users.id, projectMembers.userId))
    .where(
      and(
        eq(projectMembers.projectId, projectId),
        eq(users.kind, "agent"),
        except ? ne(users.id, except) : undefined,
        sql`lower(${users.name}) = lower(${name})`,
      ),
    )
    .limit(1);
  if (taken) throw new HttpError(409, `Another agent here is already called ${name}.`);
}

/** What the run's own log says when its agent is taken off the project. */
const LEFT_LINE = "the agent left the project, so the board closed the run";

/**
 * Takes an agent off a project: its membership and its tokens for it go, and
 * its user row stays, with the runs, comments and activity that hang off it.
 * Both the agent route and the member route remove an agent through here, so
 * an agent that holds a task cannot leave by the door that forgot to ask.
 */
export async function removeAgent(tx: Tx, projectId: string, agentId: string): Promise<void> {
  const openHere = and(
    eq(agentRuns.agentId, agentId),
    eq(agentRuns.projectId, projectId),
    isNull(agentRuns.endedAt),
  );
  /* Only a task somebody can still take over holds the agent here. A run on
     another project is that project's business, and a run on a deleted task
     has no card to take over from. */
  const [open] = await tx
    .select({ id: agentRuns.id })
    .from(agentRuns)
    .where(and(openHere, ON_A_TASK_YOU_CAN_SEE))
    .limit(1);
  if (open) throw new HttpError(409, "That agent still holds a task. Take the task over first.");

  /* A run on a deleted task would stay open for good once its agent has no
     token here to report with, so it ends as the lease ends a run: lost. */
  const ended = await tx
    .update(agentRuns)
    .set({ status: "lost", control: null, endedAt: new Date() })
    .where(and(openHere, not(ON_A_TASK_YOU_CAN_SEE)))
    .returning({ id: agentRuns.id });
  if (ended.length > 0) {
    await tx.insert(agentRunLog).values(ended.map((run) => ({ runId: run.id, text: LEFT_LINE })));
  }

  await tx
    .delete(agentTokens)
    .where(and(eq(agentTokens.agentId, agentId), eq(agentTokens.projectId, projectId)));
  await tx
    .delete(projectMembers)
    .where(and(eq(projectMembers.projectId, projectId), eq(projectMembers.userId, agentId)));
}
