/**
 * The server's one way to write a line: one JSON object per event, so one
 * search of the log finds every error with its request. No imports on
 * purpose: `instrumentation.ts` is built in a graph of its own, and `via.ts`
 * is `server-only`. A caller inside a request passes `id: requestId()`.
 */
export type Level = "error" | "warn";

export function log(level: Level, at: string, fields: Record<string, unknown> = {}): void {
  const line: Record<string, unknown> = { level, at, time: new Date().toISOString() };
  for (const [key, value] of Object.entries(fields)) {
    if (value instanceof Error) {
      line.error = value.message;
      line.stack = value.stack;
    } else if (value !== undefined) line[key] = value;
  }
  const text = JSON.stringify(line);
  if (level === "error") console.error(text);
  else console.warn(text);
}

/* The one piece of state here. A database that is down fails every publish,
   and a line for each would bury the log. */
let lastPublishLine = 0;

/** A failed publish, said at most once a minute. */
export function logPublishFailed(err: unknown, now = Date.now()): void {
  if (now - lastPublishLine < 60_000) return;
  lastPublishLine = now;
  log("warn", "publish", { error: err instanceof Error ? err : String(err) });
}
