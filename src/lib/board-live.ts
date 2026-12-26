/*
 * When an open board reads itself again. Every agent step, beat and listening
 * change rings the board's stream, and a read is the whole board and a lease
 * sweep on the server, so a ring costs one read where one is needed.
 *
 * Rings are gathered for a short burst, but the first of them never waits
 * longer than `RING_MAX_WAIT_MS`: a steady stream of rings, which an agent at work makes, would
 * otherwise keep a debounce waiting until it stopped.
 *
 * A hidden tab reads nothing, as Home's does. It remembers it was rung and
 * reads once when it is shown again. A tab that gave its stream back reads on
 * the new stream's `ready` instead, and that one read answers what it owed.
 *
 * `ready` reads after a small random wait: after a restart every tab gets it
 * in the same moment, and would all read the board at once. A burst of rings
 * waits a random share too, drawn once on its first ring, for the same reason:
 * one change rings every open board in the same moment.
 */

/** How long a ring waits for the rest of its burst. */
export const RING_BURST_MS = 140;
/** The longest a ring waits, however many come after it. */
export const RING_MAX_WAIT_MS = 2_000;
/** The most `ready` waits before it reads. */
export const READY_JITTER_MS = 600;
/** The most a burst of rings waits beyond `RING_BURST_MS`. */
export const RING_JITTER_MS = 300;

/**
 * Which tasks a read was rung for: their ids, or null when a ring named none
 * and so may concern any of them.
 */
export type Rung = string[] | null;

/** The event an open panel hears after the board read for a ring. */
export const REMOTE_CHANGE = "ushabti:remote-change";
export type RemoteChange = { taskIds: Rung };

/**
 * Whether a panel has to load itself again. `shown` is the task it is open on
 * and every task it names: a link draws that task's title and whether it is
 * over, so a ring for it changes the panel too.
 */
export function concerns(rung: Rung | undefined, shown: readonly string[]): boolean {
  return !rung || rung.some((id) => shown.includes(id));
}

export type BoardReader = {
  /** Something changed on this board; `taskId` when the ring named one. */
  ring: (taskId?: string) => void;
  /** The stream said `ready`: it may have missed something. */
  ready: () => void;
  /** The tab was shown or hidden. */
  shown: () => void;
  /** The tab gave its stream back: the next `ready` answers what is owed. */
  gone: () => void;
  stop: () => void;
};

export function boardReader({
  read,
  rung,
  hidden,
  now = () => Date.now(),
  random = Math.random,
  burst = RING_BURST_MS,
  most = RING_MAX_WAIT_MS,
  jitter = READY_JITTER_MS,
  spread = RING_JITTER_MS,
}: {
  /** Reads the board. */
  read: () => void;
  /** Tells the panel which tasks the read was rung for. */
  rung: (taskIds: Rung) => void;
  hidden: () => boolean;
  now?: () => number;
  random?: () => number;
  burst?: number;
  most?: number;
  jitter?: number;
  spread?: number;
}): BoardReader {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let first = 0;
  /* This burst's random share, drawn on its first ring. */
  let extra = 0;
  /* Rings not answered yet, and whether any of them named no task. */
  let named = new Set<string>();
  let any = false;
  let pending = false;
  /* The ready read, apart from rings, so a ring does not put it off. */
  let readyTimer: ReturnType<typeof setTimeout> | null = null;
  /* No stream since it was given back. Being shown then opens a new one,
     whose `ready` reads, so being shown reads nothing of its own. */
  let away = false;

  const fire = () => {
    timer = null;
    if (hidden()) return;
    const taskIds: Rung = any ? null : [...named];
    named = new Set();
    any = false;
    pending = false;
    read();
    rung(taskIds);
  };

  const note = (taskId?: string) => {
    if (taskId) named.add(taskId);
    else any = true;
    pending = true;
  };

  return {
    ring(taskId) {
      note(taskId);
      if (hidden()) return;
      const at = now();
      if (!timer) {
        first = at;
        extra = Math.floor(random() * spread);
      } else clearTimeout(timer);
      timer = setTimeout(fire, Math.max(0, Math.min(burst + extra, first + most - at)));
    },
    ready() {
      away = false;
      /* What was missed may be anything, so it names no task. */
      note();
      if (hidden()) return;
      if (readyTimer) clearTimeout(readyTimer);
      readyTimer = setTimeout(
        () => {
          readyTimer = null;
          if (timer) clearTimeout(timer);
          fire();
        },
        Math.floor(random() * jitter),
      );
    },
    shown() {
      if (away || hidden() || !pending || timer) return;
      first = now();
      timer = setTimeout(fire, 0);
    },
    gone() {
      away = true;
    },
    stop() {
      if (timer) clearTimeout(timer);
      if (readyTimer) clearTimeout(readyTimer);
      timer = null;
      readyTimer = null;
    },
  };
}
