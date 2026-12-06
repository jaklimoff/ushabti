import { eq } from "drizzle-orm";
import { db } from "@/db";
import { sessions, users } from "@/db/schema";
import {
  hashPassword,
  HttpError,
  insertSession,
  refuseIfLimited,
  refuseLongPassword,
  requireUser,
  setSessionCookie,
  verifyPassword,
} from "@/lib/auth";
import { body, json, route } from "@/lib/api";
import { revokeAllPersonalTokens } from "@/lib/personal-tokens";
import { addressOf, limiter, passwordByAddress, passwordByUser } from "@/lib/rate-limit";

/**
 * The way back from a password you think has leaked, and still know. Every
 * session and every personal token ends with the change, this one too: a
 * stolen copy of this cookie is a session like any other. The caller gets a
 * new session in the same transaction, so they stay signed in.
 * A password nobody knows is the reset link's job, not this route's.
 *
 * A wrong current password is counted per person and per address, as a dead
 * reset link is: a stolen session is otherwise a way to guess the password.
 */
export const POST = route(async (req: Request) => {
  const user = await requireUser();
  const keys = [passwordByUser(user.id), passwordByAddress(addressOf(req.headers))];
  for (const key of keys) refuseIfLimited(key);
  try {
    return await change(req, user.id);
  } catch (err) {
    if (err instanceof HttpError) for (const key of keys) limiter.hit(key);
    throw err;
  }
});

async function change(req: Request, userId: string): Promise<Response> {
  const input = await body<{ current?: string; next?: string }>(req);

  if (typeof input.current !== "string" || typeof input.next !== "string") {
    throw new HttpError(400, "Send the password you use now and the one you want.");
  }
  if (input.next.length < 8) {
    throw new HttpError(400, "The new password must have at least 8 characters.");
  }
  refuseLongPassword(input.current);
  refuseLongPassword(input.next);

  const [row] = await db
    .select({ passwordHash: users.passwordHash })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!row?.passwordHash) throw new HttpError(400, "This account has no password.");
  if (!(await verifyPassword(input.current, row.passwordHash))) {
    throw new HttpError(403, "That is not the password you use now.");
  }

  const passwordHash = await hashPassword(input.next);
  const fresh = await db.transaction(async (tx) => {
    await tx.update(users).set({ passwordHash }).where(eq(users.id, userId));
    await tx.delete(sessions).where(eq(sessions.userId, userId));
    // A token made by whoever knew the old password would outlive it.
    await revokeAllPersonalTokens(userId, tx);
    return insertSession(userId, tx);
  });
  await setSessionCookie(fresh);

  return json({ ok: true });
}
