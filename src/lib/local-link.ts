/**
 * Whether a link opens only on the computer that made it. That is the case
 * when its host is exactly `localhost` or `127.0.0.1`, as on the quick start,
 * which serves on 127.0.0.1 only. A name on the local network, a tunnel and
 * a public address all open elsewhere, so they say nothing.
 */
export function opensOnlyHere(link: string): boolean {
  let host: string;
  try {
    host = new URL(link).hostname.toLowerCase();
  } catch {
    return false;
  }
  return host === "localhost" || host === "127.0.0.1";
}

/** Where the self-host guide says how to give the board an address a team can reach. */
export const REACHABLE_ADDRESS_HELP = "https://ushabti.dev/start/self-host/#the-proxy-in-front";
