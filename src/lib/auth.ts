import "server-only";
import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { cookies, headers } from "next/headers";
import { and, eq, gt, lte } from "drizzle-orm";
import { db } from "@/db";
import { projectMembers, projects, sessions, users } from "@/db/schema";
import { bearerToken, holderOfToken, isPersonalToken } from "./agents";
import { personOfToken } from "./personal-tokens";
import { readAgentActs, type AgentActs } from "./roles";
import { actingVia } from "./via";
import { isId } from "./ids";
import {
  addressOf,
  type Held,
  limiter,
  retryAfterSeconds,
  tokenByAddress,
  tooManyMessage,
} from "./rate-limit";

const scrypt = promisify(scryptCb) as (
  password: string,
  salt: Buffer,
  keylen: number,
) => Promise<Buffer>;

const SESSION_COOKIE = "ushabti_session";
const SESSION_DAYS = 30;

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, 64);
  return `scrypt$${salt.toString("hex")}$${key.toString("hex")}`;
}

/** The longest password any route takes. scrypt reads every character, so a
    megabyte of password is a megabyte of work before the answer. */
export const MAX_PASSWORD = 256;

/** Refuses a password too long to hash, before it is hashed. */
export function refuseLongPassword(password: string): void {
  if (password.length > MAX_PASSWORD) {
    throw new HttpError(400, `A password can have at most ${MAX_PASSWORD} characters.`);
  }
}

/**
 * A hash of a password nobody has. Sign-in checks against it when no account
 * uses the email, so an unknown email takes as long as a wrong password and
 * the time of the answer does not say whether an account exists.
 */
export const DUMMY_HASH =
  "scrypt$d88fd818f9a0dc077c9eeb8ef5d3cb6f$dbdb4a15a455dd3a99db0d57b5a620fc4110fdb0697afc728b650420e19e92894df7dbf7c480a71b21ce1946ed61db88ae562041deeb2414e85706589ade2d89";

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, saltHex, keyHex] = stored.split("$");
  if (scheme !== "scrypt" || !saltHex || !keyHex) return false;
  const key = await scrypt(password, Buffer.from(saltHex, "hex"), 64);
  const expected = Buffer.from(keyHex, "hex");
  if (expected.length !== key.length) return false;
  return timingSafeEqual(key, expected);
}

/**
 * What a session row holds for a cookie: its SHA-256 digest, as a token is
 * stored. A copy of the database, such as a backup, then holds nothing that
 * signs anybody in.
 */
export function sessionDigest(cookie: string): string {
  return createHash("sha256").update(cookie, "utf8").digest("hex");
}

export async function createSession(userId: string): Promise<void> {
  // Nothing else ever clears a dead session, so a sign-in clears its own.
  await db
    .delete(sessions)
    .where(and(eq(sessions.userId, userId), lte(sessions.expiresAt, new Date())));
  await setSessionCookie(await insertSession(userId));
}

export type NewSession = { cookie: string; expiresAt: Date };

/**
 * Writes a session row and answers its cookie, which nobody holds yet. A
 * caller inside a transaction sets the cookie with `setSessionCookie` after
 * the commit, so a rollback never hands the browser a session that is not
 * there.
 */
export async function insertSession(
  userId: string,
  tx: Pick<typeof db, "insert"> = db,
): Promise<NewSession> {
  const cookie = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000);
  await tx.insert(sessions).values({ id: sessionDigest(cookie), userId, expiresAt });
  return { cookie, expiresAt };
}

/**
 * Whether the session cookie carries Secure. A browser drops such a cookie
 * on plain http, so the sign-in pages read this too and say so.
 */
export function sessionCookieSecure(): boolean {
  return process.env.NODE_ENV === "production";
}

export async function setSessionCookie({ cookie, expiresAt }: NewSession): Promise<void> {
  const jar = await cookies();
  jar.set(SESSION_COOKIE, cookie, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: sessionCookieSecure(),
    expires: expiresAt,
  });
}

/** The id of this request's session row, if it carries a session cookie. */
export async function currentSessionId(): Promise<string | null> {
  const jar = await cookies();
  const cookie = jar.get(SESSION_COOKIE)?.value;
  return cookie ? sessionDigest(cookie) : null;
}

export async function destroySession(): Promise<void> {
  const id = await currentSessionId();
  if (id) await db.delete(sessions).where(eq(sessions.id, id));
  (await cookies()).delete(SESSION_COOKIE);
}

export type CurrentUser = {
  id: string;
  email: string;
  name: string;
  color: string;
  emoji: string | null;
  /** Whether an unanswered ask may reach this person by email. */
  askMail: boolean;
};

export { signupIsOpen } from "./signup";

/**
 * Whoever is behind a request: a person with a session cookie, or an agent
 * with a token. From here down the two are treated the same, which is the
 * whole point: an agent is a member of the project like anybody else.
 */
export type Actor = {
  id: string;
  name: string;
  color: string;
  emoji: string | null;
  kind: "human" | "agent";
  /** Set for an agent. The token opens this project and no other. */
  tokenProjectId?: string;
  /** Set for an agent: the token it came with, which is what listens. */
  tokenId?: string;
  /**
   * Set for a person who came with a personal token instead of a session.
   * They act as themselves, minus anything that lets somebody else in: see
   * `signedInOnly` in `api.ts`.
   */
  personalTokenId?: string;
  /** The name of that token, which the feed shows as "via". */
  personalTokenName?: string;
};

export async function getCurrentUser(): Promise<CurrentUser | null> {
  const id = await currentSessionId();
  if (!id) return null;

  const rows = await db
    .select({
      id: users.id,
      email: users.email,
      name: users.name,
      color: users.color,
      emoji: users.avatarEmoji,
      askMail: users.askMail,
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.id, id), gt(sessions.expiresAt, new Date())))
    .limit(1);

  const row = rows[0];
  // An agent has no email and never holds a session, so the fallback is dead
  // code that keeps the type honest.
  return row ? { ...row, email: row.email ?? "" } : null;
}

/** The person signed in with a session. A personal token is not enough. */
export async function requireUser(): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (user) return user;
  const token = bearerToken((await headers()).get("authorization"));
  if (token && isPersonalToken(token)) throw new HttpError(403, PERSONAL_REFUSAL);
  throw new HttpError(401, "Sign in first.");
}

export const PERSONAL_REFUSAL = "A personal token cannot do this. Sign in to do it.";

/** The token first, then the cookie. Null when the request carries neither. */
export async function getActor(): Promise<Actor | null> {
  const head = await headers();
  const token = bearerToken(head.get("authorization"));
  if (token && isPersonalToken(token)) {
    const person = await personOfToken(token);
    if (!person) refuseToken(head);
    actingVia(person.id, person.tokenId);
    return {
      id: person.id,
      name: person.name,
      color: person.color,
      emoji: person.emoji,
      kind: "human",
      personalTokenId: person.tokenId,
      personalTokenName: person.tokenName,
    };
  }
  if (token) {
    const holder = await holderOfToken(token);
    /* The token is looked up first on purpose: a good one is never counted
       and never waits, however hard somebody else is guessing from the same
       address. Only a token that opens nothing is a guess. */
    if (!holder) refuseToken(head);
    return {
      id: holder.id,
      name: holder.name,
      color: holder.color,
      emoji: holder.emoji,
      kind: "agent",
      tokenProjectId: holder.projectId,
      tokenId: holder.tokenId,
    };
  }

  const user = await getCurrentUser();
  if (!user) return null;
  return { id: user.id, name: user.name, color: user.color, emoji: user.emoji, kind: "human" };
}

/** A token that opens nothing is a guess, whichever kind it claims to be. */
function refuseToken(head: Headers): never {
  const key = tokenByAddress(addressOf(head));
  refuseIfLimited(key);
  limiter.hit(key);
  throw new HttpError(401, "That token is not valid any more.");
}

export async function requireActor(): Promise<Actor> {
  const actor = await getActor();
  if (!actor) throw new HttpError(401, "Sign in first, or send an agent token.");
  return actor;
}

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** Headers the answer must carry. A 429 says how long to wait in one. */
    readonly headers?: Record<string, string>,
  ) {
    super(message);
  }
}

/**
 * Refuses a caller that has spent its tries.
 *
 * One sentence, so a form can show it, and a `Retry-After` in seconds, so an
 * agent waits the right length of time instead of hammering.
 */
export function refuseIfLimited(key: string): void {
  const wait = limiter.waitMs(key);
  if (wait <= 0) return;
  throw new HttpError(429, tooManyMessage(wait), {
    "Retry-After": String(retryAfterSeconds(wait)),
  });
}

/**
 * Holds one try on each key before a password is checked, waiting while the
 * cap is full of tries still being checked, and refuses a key that has spent
 * its tries. The caller ends the try: `failed` for a wrong password, `passed`
 * for everything else, in a `finally` so no try is held for ever.
 */
export async function takeTries(keys: string[]): Promise<Held> {
  for (;;) {
    const taken = limiter.take(keys);
    if ("held" in taken) return taken.held;
    if ("busy" in taken) {
      await taken.busy;
      continue;
    }
    throw new HttpError(429, tooManyMessage(taken.refusedMs), {
      "Retry-After": String(retryAfterSeconds(taken.refusedMs)),
    });
  }
}

/**
 * Signs in with a password that was checked against `checked`, the hash read
 * before the check. A change of password between the two refuses it: the
 * user's row is locked while the session is written, so a change either
 * commits first and is seen here, or waits and then deletes this session
 * with the rest.
 */
export async function createSessionFor(userId: string, checked: string): Promise<void> {
  const fresh = await db.transaction(async (tx) => {
    const [row] = await tx
      .select({ passwordHash: users.passwordHash })
      .from(users)
      .where(eq(users.id, userId))
      .for("share");
    if (row?.passwordHash !== checked) return null;
    // Nothing else ever clears a dead session, so a sign-in clears its own.
    await tx
      .delete(sessions)
      .where(and(eq(sessions.userId, userId), lte(sessions.expiresAt, new Date())));
    return insertSession(userId, tx);
  });
  if (!fresh) throw new HttpError(401, PASSWORD_CHANGED);
  await setSessionCookie(fresh);
}

export const PASSWORD_CHANGED =
  "The password changed while you signed in. Sign in with the new one.";

export type Membership = {
  projectId: string;
  projectName: string;
  projectKey: string;
  ownerId: string;
  role: string;
  /** An agent's switches on this board, read afresh; see `agentMay`. */
  acts: AgentActs;
};

/** Throws unless the user is a member of the project. */
export async function requireMembership(userId: string, projectId: string): Promise<Membership> {
  if (!isId(projectId)) throw new HttpError(404, "Project not found.");
  const rows = await db
    .select({
      projectId: projects.id,
      projectName: projects.name,
      projectKey: projects.key,
      ownerId: projects.ownerId,
      role: projectMembers.role,
      acts: projectMembers.acts,
    })
    .from(projectMembers)
    .innerJoin(projects, eq(projects.id, projectMembers.projectId))
    .where(and(eq(projectMembers.projectId, projectId), eq(projectMembers.userId, userId)))
    .limit(1);

  const row = rows[0];
  if (!row) throw new HttpError(404, "Project not found.");
  return { ...row, acts: readAgentActs(row.acts) };
}
