import "server-only";
import { and, eq, exists, gt, isNull, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { agentTokens, personalTokens, projectMembers, sessions } from "@/db/schema";
import { currentSessionId, type Actor } from "./auth";

/**
 * What let a stream in, kept by id. A stream outlives the request that
 * opened it, so it cannot read the cookie or the header again; it asks the
 * database whether the same session or token still opens the door.
 */
export type Holder = {
  userId: string;
  sessionId: string | null;
  agentTokenId: string | null;
  personalTokenId: string | null;
};

/** Called while the request is still here, right after the guard. */
export async function holderOf(actor: Actor): Promise<Holder> {
  const token = actor.tokenId ?? actor.personalTokenId ?? null;
  return {
    userId: actor.id,
    sessionId: token ? null : await currentSessionId(),
    agentTokenId: actor.tokenId ?? null,
    personalTokenId: actor.personalTokenId ?? null,
  };
}

/** The holder is still a member of the project, as a condition of one statement. */
function stillMember(userId: string, projectId: string) {
  return exists(
    db
      .select({ one: sql`1` })
      .from(projectMembers)
      .where(and(eq(projectMembers.projectId, projectId), eq(projectMembers.userId, userId))),
  );
}

/**
 * Whether the session or token that opened a stream still holds, and, with a
 * project, whether its holder is still a member. A stream asks on every ping
 * and closes on a no, so a removed member or a revoked token stops hearing
 * rings and presence within one. It is one statement: the ping is the
 * commonest request a busy server answers.
 */
export async function stillAllowed(holder: Holder, projectId?: string): Promise<boolean> {
  const now = new Date();
  const member = projectId ? stillMember(holder.userId, projectId) : undefined;
  let held: unknown[];
  if (holder.agentTokenId) {
    held = await db
      .select({ id: agentTokens.id })
      .from(agentTokens)
      .where(
        and(
          eq(agentTokens.id, holder.agentTokenId),
          eq(agentTokens.agentId, holder.userId),
          isNull(agentTokens.revokedAt),
          member,
        ),
      )
      .limit(1);
  } else if (holder.personalTokenId) {
    held = await db
      .select({ id: personalTokens.id })
      .from(personalTokens)
      .where(
        and(
          eq(personalTokens.id, holder.personalTokenId),
          eq(personalTokens.userId, holder.userId),
          isNull(personalTokens.revokedAt),
          or(isNull(personalTokens.expiresAt), gt(personalTokens.expiresAt, now)),
          member,
        ),
      )
      .limit(1);
  } else if (holder.sessionId) {
    held = await db
      .select({ id: sessions.id })
      .from(sessions)
      .where(
        and(
          eq(sessions.id, holder.sessionId),
          eq(sessions.userId, holder.userId),
          gt(sessions.expiresAt, now),
          member,
        ),
      )
      .limit(1);
  } else {
    return false;
  }
  return held.length > 0;
}

/**
 * An agent's ping: whether its token still opens the board, and, only if it
 * does, a touch of the token's listening moment, in one statement. The check
 * and the touch are one write, so a revoked token or a removed agent is never
 * counted as listening again.
 */
export async function stillListening(holder: Holder, projectId: string): Promise<boolean> {
  if (!holder.agentTokenId) return stillAllowed(holder, projectId);
  const touched = await db
    .update(agentTokens)
    .set({ listeningAt: new Date() })
    .where(
      and(
        eq(agentTokens.id, holder.agentTokenId),
        eq(agentTokens.agentId, holder.userId),
        isNull(agentTokens.revokedAt),
        stillMember(holder.userId, projectId),
      ),
    )
    .returning({ id: agentTokens.id });
  return touched.length > 0;
}
