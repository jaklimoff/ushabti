import { HttpError } from "./auth";
import { forgotConfig } from "./forgot";

type Env = Record<string, string | undefined>;

/**
 * The address this board is reached at, as the browser that asked reached it.
 * The person who asked has to send a link to somebody, so it has to be the
 * address their team uses and not the one the container listens on.
 *
 * The forwarded headers are believed, so they are at least read as an
 * address: a scheme that is not http or https, or a host that does not parse,
 * is refused rather than handed on as a link.
 */
export function originOf(req: Request): string {
  const host = first(req.headers.get("x-forwarded-host")) ?? req.headers.get("host");
  if (!host) return new URL(req.url).origin;
  const proto = (
    first(req.headers.get("x-forwarded-proto")) ?? new URL(req.url).protocol.slice(0, -1)
  ).toLowerCase();
  if (proto !== "http" && proto !== "https") throw unreadable();
  // A host that smuggles a path, a user or a query is not a host.
  if (/[/\\@?#\s]/.test(host)) throw unreadable();
  try {
    return new URL(`${proto}://${host}`).origin;
  } catch {
    throw unreadable();
  }
}

/**
 * The address a link starts with, and whether the server may mail it. A link
 * the server mails goes to somebody who did not ask, so it is built from
 * `USHABTI_URL`, as "Forgot password?" builds its own, and never from the
 * request's headers. Without that setting nothing is mailed, and the link the
 * screen shows is built from the request as before.
 */
export function linkOrigin(
  req: Request,
  env: Env = process.env,
): { origin: string; mail: boolean } {
  const config = forgotConfig(env);
  if (config.on) return { origin: config.origin, mail: true };
  return { origin: originOf(req), mail: false };
}

function unreadable(): HttpError {
  return new HttpError(400, "The address this request came through is not a web address.");
}

/* A chain of proxies joins its values with commas; the first is the one the
   browser reached. */
function first(value: string | null): string | null {
  if (value === null) return null;
  return value.split(",")[0].trim() || null;
}
