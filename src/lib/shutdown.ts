/*
 * What the server does with its open streams when it is told to stop.
 *
 * Next's own SIGTERM handler closes the server and waits for every request to
 * finish, and a stream never finishes: each deploy waited out the whole grace
 * period and was killed, with whatever was half done. So every stream is
 * held here, and on SIGTERM each is ended. The browser opens a new one on the
 * next server. Once the streams' goodbyes are written, the LISTEN connection
 * closes. Requests that are running finish, Next exits, and the pool closes
 * in that exit, after the last of them. If something still holds on, the
 * process leaves after a few seconds anyway.
 */

type End = () => void;

/* Next builds the instrumentation hook and the routes into separate module
   graphs, so the one register they share has to sit on the process. */
const KEY = Symbol.for("ushabti.shutdown");
type Register = { open: Set<End>; stopping: boolean; owed?: Set<Promise<unknown>> };
const held = globalThis as typeof globalThis & { [KEY]?: Register };
const register: Register = (held[KEY] ??= { open: new Set(), stopping: false });
const owed: Set<Promise<unknown>> = (register.owed ??= new Set());

/** How long a stop may take before the process leaves anyway. */
export const STOP_DEADLINE_MS = 5_000;

/** Whether the server was told to stop. A new stream is refused then. */
export function isStopping(): boolean {
  return register.stopping;
}

/**
 * Holds a stream open until it closes. Gives back what lets it go. A stream
 * that asks once the stop began is ended at once.
 */
export function holdStream(end: End): () => void {
  if (register.stopping) {
    end();
    return () => {};
  }
  register.open.add(end);
  return () => {
    register.open.delete(end);
  };
}

/** How many streams are held now. */
export function heldStreams(): number {
  return register.open.size;
}

/**
 * A write a closing stream still owes the database, such as its goodbye. A
 * stop waits for it before it closes the pool.
 */
export function owe(work: Promise<unknown>): void {
  const settled = work.then(
    () => undefined,
    () => undefined,
  );
  owed.add(settled);
  void settled.then(() => owed.delete(settled));
}

/** Ends every open stream. Gives back how many there were. */
export function endStreams(): number {
  register.stopping = true;
  const ends = [...register.open];
  register.open.clear();
  for (const end of ends) {
    try {
      end();
    } catch {
      /* one stream that fails to end must not keep the others open */
    }
  }
  return ends.length;
}

export type StopOptions = {
  /** How long a stop may take before the process leaves anyway. */
  deadlineMs?: number;
  /** Ends the LISTEN connection. Only the streams use it, so it goes as soon
      as their goodbyes are written. */
  closeListen?: () => Promise<unknown>;
  /** Ends the pool. A running request still needs it, so it goes last. */
  closePool?: () => Promise<unknown>;
  /** Puts `last` in front of the exit Next makes once its server has closed,
      which is after every running request has answered. */
  beforeExit?: (last: (code: number) => void) => void;
};

/**
 * Called once as the server starts. `exit` is the process's, given so a test
 * can watch it. Next closes the server, waits for the running requests and
 * exits itself; this ends the streams so that wait is short, closes LISTEN
 * once their goodbyes are written, and closes the pool in Next's exit.
 */
export function onStop(
  on: (signal: "SIGTERM" | "SIGINT", listener: () => void) => void,
  exit: (code: number) => void,
  {
    deadlineMs = STOP_DEADLINE_MS,
    closeListen = async () => undefined,
    closePool = async () => undefined,
    beforeExit = () => {},
  }: StopOptions = {},
) {
  let done = false;
  const stop = (code: number) => () => {
    if (done) return;
    done = true;
    endStreams();
    setTimeout(() => exit(code), deadlineMs).unref?.();
    let leaving = false;
    beforeExit((asked) => {
      if (leaving) return;
      leaving = true;
      /* A goodbye is a pool write, so the pool waits for it too. */
      void Promise.all([...owed])
        .then(() => closePool())
        .catch(() => {
          /* leaving is what matters now */
        })
        .finally(() => exit(asked));
    });
    void Promise.all([...owed])
      .then(() => closeListen())
      .catch(() => {
        /* the deadline still comes */
      });
  };
  on("SIGTERM", stop(143));
  on("SIGINT", stop(130));
}
