/**
 * A browser drops a Secure cookie on plain http, except where it counts the
 * page as safe anyway: localhost and the loopback addresses. There a sign-in
 * works and leaves nothing behind, and the person lands on the form again.
 */
const SAFE_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

export type PageAddress = { protocol: string; hostname: string };

/** Whether a sign-in on this page would set a cookie the browser drops. */
export function signInWillNotStay(secureCookie: boolean, where: PageAddress): boolean {
  if (!secureCookie) return false;
  if (where.protocol !== "http:") return false;
  const host = where.hostname.toLowerCase();
  return !SAFE_HOSTS.has(host) && !host.endsWith(".localhost");
}

/** The page's own address, read in the browser after it mounts. */
export function pageAddress(): PageAddress {
  return { protocol: window.location.protocol, hostname: window.location.hostname };
}
