import "server-only";
import { NextResponse } from "next/server";
import { HttpError, PERSONAL_REFUSAL, requireActor, requireMembership, requireUser } from "./auth";
import { forgetChangelog } from "./changelog-shelf";
import { publish, type BoardEvent } from "./events";
import { isId, lowerId, notAnId } from "./ids";
import {
  AGENT_ACT_WORDS,
  agentMay,
  canManage,
  isOwner,
  outranks,
  roleChangeRefusal,
  type AgentAct,
  type AgentActs,
} from "./roles";
import { originOf } from "./origin";
import { log } from "./log";
import { SKILL_HEADER, skillVersion } from "./skill-version";
import { inRequest, requestId } from "./via";
import { classifyDbError } from "@/db/timeouts";
import { MAX_DESCRIPTION } from "./limits";

export { HttpError };

export function json(data: unknown, status = 200) {
  return NextResponse.json(data, { status });
}

export function fail(status: number, message: string, headers?: Record<string, string>) {
  return NextResponse.json({ error: message }, { status, headers });
}

/**
 * Wraps a route handler so thrown HttpErrors become clean JSON responses.
 * Every answer carries the request's id, and a 5xx writes one log line with
 * the same id, so a person who reads the header can find the line. It also
 * names the board.mjs this board serves, so an agent learns that its copy is
 * another one without asking.
 */
export function route<Ctx>(handler: (req: Request, ctx: Ctx) => Promise<Response>) {
  return (req: Request, ctx: Ctx): Promise<Response> =>
    inRequest(async () => {
      const started = Date.now();
      const id = requestId();
      if (crossSite(req)) return stamped(fail(403, "This request came from another site."), id);
      let res: Response;
      try {
        res = await handler(req, lowerParams(ctx));
      } catch (err) {
        const line = () => ({
          id,
          method: req.method,
          path: new URL(req.url).pathname,
          ms: Date.now() - started,
          error: err instanceof Error ? err : String(err),
        });
        if (err instanceof HttpError) res = fail(err.status, err.message, err.headers);
        else if (classifyDbError(err) === "busy") {
          /* A wait ran out, a lock race was rolled back, or a connection went:
             the database is busy, not broken, and a retry may pass. */
          log("warn", "route", { ...line(), status: 503, code: codeOf(err) });
          res = fail(503, "The server is busy. Try again in a moment.", { "Retry-After": "5" });
        } else {
          log("error", "route", { ...line(), status: 500 });
          res = fail(500, "Something went wrong on the server.");
        }
      }
      /* Plain, never packed here: Next's own server packs a route's answer
         (vercel/next.js#101220). A route must never set Content-Encoding, because
         Next strips it and still sends the packed bytes (vercel/next.js#101192). */
      return stamped(res, id);
    }, req.headers.get("x-request-id"));
}

/**
 * A path names a row in either case, but a value is jsonb and every reader of
 * it compares text, so an upper-case option id found the option and then
 * matched no task. Every id in a path is put in the one form here, before any
 * route reads it, so no route needs to remember.
 */
export function lowerParams<Ctx>(ctx: Ctx): Ctx {
  const params = (ctx as { params?: unknown } | undefined)?.params;
  if (!params || typeof (params as Promise<unknown>).then !== "function") return ctx;
  const lowered = (params as Promise<Record<string, unknown>>).then((all) =>
    Object.fromEntries(Object.entries(all ?? {}).map(([k, v]) => [k, isId(v) ? lowerId(v) : v])),
  );
  return { ...ctx, params: lowered } as Ctx;
}

/* The handler's own Response, with the id and the skill's version on it. A
   proxied response's headers can be immutable, and then it goes out without. */
function stamped(res: Response, id: string | undefined): Response {
  const skill = skillVersion();
  try {
    if (id) res.headers.set("X-Request-Id", id);
    if (skill) res.headers.set(SKILL_HEADER, skill);
  } catch {
    // Immutable headers: the answer matters more than either.
  }
  return res;
}

/* The code the database or Node gave, for the log line. */
function codeOf(err: unknown): string {
  for (let e: unknown = err, depth = 0; e && typeof e === "object" && depth < 5; depth++) {
    const { code, cause } = e as { code?: unknown; cause?: unknown };
    if (typeof code === "string") return code;
    e = cause;
  }
  return "no code";
}

const READS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * A write a browser sent from a page of another site. `SameSite=Lax` lets a
 * sibling subdomain through, so the cookie alone proves nothing. A request
 * with no `Origin` is not a browser's write — an agent or a script with a
 * token — and passes. Only the host is compared: a proxy that ends TLS may
 * not say the request was https, and the host is what a stranger cannot fake.
 */
export function crossSite(req: Request): boolean {
  if (READS.has(req.method.toUpperCase())) return false;
  const origin = req.headers.get("origin");
  if (origin === null) return false;
  let from: string;
  try {
    from = new URL(origin).host;
  } catch {
    return true;
  }
  let to: string;
  try {
    to = new URL(originOf(req)).host;
  } catch {
    // A forwarded header nobody can read: no proof the write is ours.
    return true;
  }
  return from.toLowerCase() !== to.toLowerCase();
}

/** The largest JSON body a route reads. The largest field is a 20,000
 * character text, which is at most 80 KB of UTF-8, so this leaves room. */
export const MAX_BODY_BYTES = 1024 * 1024;

const BODY_TOO_LARGE = "That request is larger than 1 MB.";

/**
 * The bytes of a body, up to `max`, refused with 413 past it.
 *
 * It reads the stream and stops at the cap, because `Content-Length` is a
 * claim: a chunked body or an HTTP/2 one need not carry it, and `req.json()`
 * would hold whatever arrives. A length that says too much is refused before
 * anything is read.
 */
export async function readCapped(
  req: Request,
  max: number,
  tooLarge: string,
): Promise<Uint8Array<ArrayBuffer>> {
  const said = Number(req.headers.get("content-length") ?? "0");
  if (Number.isFinite(said) && said > max) throw new HttpError(413, tooLarge);
  if (!req.body) return new Uint8Array(0);
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => {});
      throw new HttpError(413, tooLarge);
    }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    all.set(chunk, at);
    at += chunk.byteLength;
  }
  return all;
}

async function bodyText(req: Request): Promise<string> {
  let bytes: Uint8Array<ArrayBuffer>;
  try {
    bytes = await readCapped(req, MAX_BODY_BYTES, BODY_TOO_LARGE);
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(400, "The request body must be JSON.");
  }
  return new TextDecoder().decode(bytes);
}

function asObject<T>(text: string): T {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new HttpError(400, "The request body must be JSON.");
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed))
    throw new HttpError(400, "The body must be a JSON object.");
  return parsed as T;
}

/* Every route reads its fields off an object; a body of `null`, a number or
   an array would throw on the first read and answer 500. */
export async function body<T = Record<string, unknown>>(req: Request): Promise<T> {
  return asObject<T>(await bodyText(req));
}

/** As `body`, for a route whose body may be left out: an empty one reads as
 * null, so the route can take its defaults. */
export async function optionalBody<T = Record<string, unknown>>(req: Request): Promise<T | null> {
  const text = await bodyText(req);
  return text.trim() ? asObject<T>(text) : null;
}

export function str(
  value: unknown,
  field: string,
  opts: { max?: number; min?: number } = {},
): string {
  if (typeof value !== "string") throw new HttpError(400, `${field} must be text.`);
  const trimmed = value.trim();
  const min = opts.min ?? 1;
  if (trimmed.length < min) throw new HttpError(400, `${field} cannot be empty.`);
  if (opts.max && trimmed.length > opts.max)
    throw new HttpError(400, `${field} is too long (max ${opts.max} characters).`);
  return trimmed;
}

/** The refusal of a value write whose body has no `value` key. */
export const VALUE_SAID = 'Say the value as "value". Send null to clear it.';

/** A switch: `true` or `false` and nothing else. `!!` once read the text
 * "false" as yes, so a caller who quoted it got the opposite. Left out reads as
 * undefined, which a route takes as "leave it alone". */
export function optionalBool(value: unknown, field: string): boolean | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "boolean") throw new HttpError(400, `${field} must be true or false.`);
  return value;
}

export function optionalStr(
  value: unknown,
  field: string,
  max = MAX_DESCRIPTION,
): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string") throw new HttpError(400, `${field} must be text.`);
  if (value.length > max) throw new HttpError(400, `${field} is too long.`);
  return value;
}

/**
 * An id, read before the database sees it.
 *
 * Every id is a UUID, and Postgres answers anything else with an error we
 * cannot tell from a fault of ours, so the caller was handed a `500` for a
 * request that was merely wrong. This is the one place that says so. The
 * lookups every route already goes through — `guard`, `taskProjectId`,
 * `runContext` and their neighbours — call it, so no route has to remember.
 */
export function readId(value: unknown, what: string): string {
  if (!isId(value)) throw new HttpError(400, notAnId(what));
  /* One form, so a route that compares or stores the id needs no second. */
  return lowerId(value);
}

/**
 * Authenticates the caller and confirms membership of the project. The caller
 * is a person with a session cookie or an agent with a token; every route
 * below this line treats the two the same.
 */
export async function guard(projectId: string) {
  const user = await requireActor();
  /* After the caller is known, so a project route still answers a stranger
     "sign in first". A task route cannot: it reads the task to find the
     project, so `taskProjectId` has already read the id by then. */
  readId(projectId, "project");
  if (user.tokenProjectId && user.tokenProjectId !== projectId) {
    throw new HttpError(403, "That token belongs to another project.");
  }
  const membership = await requireMembership(user.id, projectId);
  return { user, membership };
}

/** For the few routes only a person may call. */
export function humanOnly(actor: { kind: string }) {
  if (actor.kind !== "human") throw new HttpError(403, "Only a person can do this.");
}

/**
 * For what lets somebody or something in, or hands data out on its own:
 * agents and their tokens, members, invites, reset links, webhooks, the
 * owner's acts and personal tokens themselves. A personal token is its person
 * on a board, but a leaked one must never be able to open the door to anybody
 * else, so these ask for a session.
 */
export function signedInOnly(actor: { personalTokenId?: string }) {
  if (actor.personalTokenId) throw new HttpError(403, PERSONAL_REFUSAL);
}

/** For the run routes, which belong to the agent doing the work. */
export function agentOnly(actor: { kind: string }) {
  if (actor.kind !== "agent") throw new HttpError(403, "Only an agent can do this.");
}

/**
 * For the acts an admin can switch off for one agent on one board. A person,
 * with a session or a personal token, always passes: the switches are an
 * agent's and only take away. The rule is `agentMay` in `roles.ts`.
 */
export function mayOnly(
  actor: { kind: string; name: string },
  membership: { acts: AgentActs },
  ...acts: AgentAct[]
) {
  if (actor.kind !== "agent") return;
  for (const act of acts) {
    if (agentMay(membership.acts, act)) continue;
    throw new HttpError(
      403,
      `This project does not let ${actor.name} ${AGENT_ACT_WORDS[act].verb}.`,
    );
  }
}

/**
 * People, agents and the shape of a project belong to the owner and the
 * admins. A member writes values, comments and runs all day; only an admin or
 * the owner removes a property, an option or a view, adds a person or issues a
 * token, and only a person does it at all. An agent that loses a token would
 * otherwise take the board apart with it. The rule itself is `canManage` in
 * `roles.ts`, which the settings panels read too.
 */
export function adminOnly(actor: { kind: string }, membership: { role: string }, what: string) {
  humanOnly(actor);
  if (!canManage(membership.role)) {
    throw new HttpError(403, `Only the owner or an admin can ${what}.`);
  }
}

/**
 * For the few acts that stay the owner's alone: deleting the project, handing
 * it over, and changing an admin's role. An admin who could do these could
 * remove the owner, which is the thing a second owner would have done. None
 * is open to a personal token.
 */
export function ownerOnly(
  actor: { kind: string; personalTokenId?: string },
  membership: { role: string },
  what: string,
) {
  humanOnly(actor);
  signedInOnly(actor);
  if (!isOwner(membership.role)) throw new HttpError(403, `Only the owner can ${what}.`);
}

/**
 * For acting on one other person: removing them or making them a reset link.
 * An admin may act on a member, and only the owner on an admin, so two admins
 * cannot take each other out. `what` is the verb, as in "remove".
 */
export function outranksOnly(
  actor: { kind: string },
  membership: { role: string },
  target: { role: string },
  what: string,
) {
  adminOnly(actor, membership, `${what} a member`);
  if (outranks(membership.role, target.role)) return;
  throw new HttpError(
    403,
    isOwner(target.role) ? `Nobody can ${what} the owner.` : `Only the owner can ${what} an admin.`,
  );
}

/** A role change, refused for the reason `roleChangeRefusal` gives. */
export function roleChangeOnly(
  actor: { kind: string },
  change: Parameters<typeof roleChangeRefusal>[0],
) {
  humanOnly(actor);
  const refusal = roleChangeRefusal(change);
  if (refusal) throw new HttpError(refusal.status, refusal.message);
}

export { requireUser };

export function clientIdOf(req: Request): string | undefined {
  return req.headers.get("x-ushabti-client") ?? undefined;
}

export async function broadcast(event: BoardEvent) {
  // Every write goes out here, so the kept public changelog is forgotten here.
  forgetChangelog(event.projectId);
  await publish(event);
}

/**
 * The place in `siblings` of the row a move lands after: -1 for the front,
 * which `afterId` asks for with null or nothing. An id that names none of
 * them is refused. It used to read as the front, so a stale or mistyped id
 * moved the row to the start of the list with nothing to say why.
 */
export function landedAt(siblings: { id: string }[], afterId: unknown, what: string): number {
  if (afterId === null || afterId === undefined || afterId === "") return -1;
  const id = typeof afterId === "string" ? lowerId(afterId) : afterId;
  const index = siblings.findIndex((s) => s.id === id);
  if (index < 0) throw new HttpError(400, `The ${what} it lands after is not in this list.`);
  return index;
}
