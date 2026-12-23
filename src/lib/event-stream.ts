import "server-only";
import { fail } from "./api";
import { HttpError } from "./auth";
import { streamPingMs } from "./intervals";
import { log } from "./log";
import { holdStream, isStopping } from "./shutdown";

/** One open stream, as its route sees it. */
export type Sse = {
  send: (payload: string) => void;
  end: () => void;
  closed: () => boolean;
};

/** What one stream route does of its own; the rest of a stream's life is here. */
export type StreamHooks = {
  /** Subscribes, after `retry` and before `ready`. A throw ends the stream. */
  hear: (sse: Sse) => Promise<void>;
  /** Once `ready` is out. */
  ready?: () => void;
  /** On every ping, after the ping itself goes out. */
  ping: (sse: Sse) => void;
  /** Once, whichever way the stream ends. */
  close: () => void;
};

const RESTARTING = "The server is restarting.";

/**
 * A stream of server-sent events, from the guard to the last ping. `open`
 * is the guard: a refusal it throws is the answer, and the stream never
 * starts. A stopping server sends the browser to the next one, asked again
 * after the guard because the stop may have begun while it was out and its
 * ends have already run.
 */
export async function eventStream(req: Request, open: () => Promise<StreamHooks>) {
  if (isStopping()) return fail(503, RESTARTING);
  let hooks: StreamHooks;
  try {
    hooks = await open();
  } catch (err) {
    if (err instanceof HttpError) return fail(err.status, err.message, err.headers);
    throw err;
  }
  if (isStopping()) return fail(503, RESTARTING);

  const encoder = new TextEncoder();
  let heartbeat: ReturnType<typeof setInterval> | null = null;
  let closed = false;
  let release: (() => void) | null = null;
  let unhear: (() => void) | null = null;

  const close = () => {
    if (closed) return;
    closed = true;
    release?.();
    unhear?.();
    if (heartbeat) clearInterval(heartbeat);
    hooks.close();
  };

  const stream = new ReadableStream({
    async start(controller) {
      const send = (payload: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(payload));
        } catch {
          /* the client went away, so nothing is left to ring */
          end();
        }
      };
      const end = () => {
        close();
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      };
      const sse: Sse = { send, end, closed: () => closed };

      /* First, so an abort during any await below still closes everything
         that await goes on to make. */
      if (req.signal.aborted) return end();
      req.signal.addEventListener("abort", end);
      unhear = () => req.signal.removeEventListener("abort", end);
      /* A stop ends it, so the server is not held open by a stream. */
      release = holdStream(end);
      if (closed) return;

      send(`retry: 3000\n\n`);
      try {
        await hooks.hear(sse);
      } catch (err) {
        /* A stream that cannot hear ends, and the browser asks again. */
        log("error", "stream", { error: err instanceof Error ? err.message : String(err) });
        return end();
      }
      if (closed) return;

      // Ready goes out after the subscriptions, so that a client which reads
      // what it missed on `ready` cannot miss what happens in between.
      send(`event: ready\ndata: {}\n\n`);
      if (closed) return;
      hooks.ready?.();

      heartbeat = setInterval(() => {
        send(`: ping\n\n`);
        hooks.ping(sse);
      }, streamPingMs());
    },
    cancel() {
      close();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      /* The socket goes with the stream. Kept alive, an ended stream left it
         idle, and a stopping server waited for it until its deadline. */
      Connection: "close",
      "X-Accel-Buffering": "no",
    },
  });
}
