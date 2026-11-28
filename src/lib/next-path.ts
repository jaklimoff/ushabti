/** The longest return path a sign-in carries. */
export const NEXT_MAX = 512;

/**
 * The path a sign-in goes back to, or null. It is the one reader of `next`,
 * on the server and in the browser, so it never sends anybody to another
 * site: only a path on this one, as `/p/abc?task=X-1`, reads as a path.
 */
export function readNextPath(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  if (raw.length === 0 || raw.length > NEXT_MAX) return null;
  if (!raw.startsWith("/")) return null;
  // `//host` and `/\host` are read by a browser as another site.
  if (raw[1] === "/" || raw[1] === "\\") return null;
  // No control characters or backslashes, which a browser may fold into `/`.
  if (/[\u0000-\u001f\u007f\\]/.test(raw)) return null;
  // A path that starts with `/` has no scheme; check what a URL reads it as all the same.
  try {
    const url = new URL(raw, "http://here.invalid");
    if (url.origin !== "http://here.invalid") return null;
  } catch {
    return null;
  }
  return raw;
}

/** The sign-in page that brings the person back to `path` after. */
export function loginFor(path: string): string {
  const next = readNextPath(path);
  return next ? `/login?next=${encodeURIComponent(next)}` : "/login";
}
