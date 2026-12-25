/**
 * The path a log line may keep. A reset link opens an account and an invite
 * link joins a project, and the token is the path itself, so whoever reads
 * the log could use it. Those two pages keep their name and lose the rest,
 * the query too; every other path is kept as it came.
 *
 * Pure, so the browser's crash report, the route that logs it and
 * `onRequestError` all ask this one place.
 */

/** The pages whose next segment is a live token. */
const TOKEN_PAGES = ["reset", "invite"];

/** What stands where the token was. */
export const HIDDEN = "…";

export function loggablePath(path: string): string {
  const match = /^\/([^/?#]+)\/[^?#]*/.exec(path);
  if (match && TOKEN_PAGES.includes(match[1]) && match[0].length > match[1].length + 2) {
    return `/${match[1]}/${HIDDEN}`;
  }
  return path;
}
