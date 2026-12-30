import "server-only";
import { subscribe } from "node:diagnostics_channel";
import type { Server } from "node:http";

/** How long one upload into the folder may take. */
export const UPLOAD_LIMIT_MS = 60 * 60 * 1000;

const onRequest = (message: unknown) => {
  (message as { server: Server }).server.requestTimeout = UPLOAD_LIMIT_MS;
};

let given = false;

/**
 * Gives a whole request an hour to arrive. Node ends one after five minutes,
 * whatever is still arriving, and a slow line needs longer for a recording.
 *
 * Next makes the HTTP server and hands it to nobody, so it is reached through
 * the message Node publishes as each request starts. The new limit holds for
 * that request too. `headersTimeout` is left alone, so a caller that is slow
 * to say what it wants is cut off as before.
 */
export function giveUploadsTime(): void {
  if (given) return;
  given = true;
  subscribe("http.server.request.start", onRequest);
}
