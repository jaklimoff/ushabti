import "server-only";
import { SILENCE_CHECK_MS } from "./home-live";
import { LISTEN_TOUCH_MS } from "./presence";

/*
 * Two timers that a test would otherwise wait out. A board keeps the values
 * in the code; the end to end server takes shorter ones from its environment
 * (`webServer.env` in playwright.config.ts), as `USHABTI_FILE_SWEEP_MS` does
 * for the file sweep. Under a second is refused, because a stream that pings
 * that often is a fault, not a test.
 */

function fromEnv(name: string, otherwise: number): number {
  const asked = Number(process.env[name]);
  return Number.isFinite(asked) && asked >= 1000 ? asked : otherwise;
}

/** How often an open stream pings, which is also how often it touches its lease. */
export function streamPingMs(): number {
  return fromEnv("USHABTI_STREAM_PING_MS", LISTEN_TOUCH_MS);
}

/** How often Home and the sidebar look again on their own while an agent works. */
export function silenceCheckMs(): number {
  return fromEnv("USHABTI_SILENCE_CHECK_MS", SILENCE_CHECK_MS);
}
