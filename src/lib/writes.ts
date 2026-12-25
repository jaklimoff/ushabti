/*
 * Which of this tab's writes are still out, and whether a read may land.
 *
 * A read answers with things as they were when the server got to it. If one of
 * this tab's writes was out at any moment while the read was, the answer may
 * be from before that write, and drawing it quietly undoes the click that
 * sent the write. Counting only the writes that start during a read is not
 * enough: a write sent a moment before the read can reach the database after
 * the read is answered. So the count moves when a write goes out and again
 * when it is answered, and a read that went out while a write was out never
 * lands.
 *
 * Of two reads, only the newer one lands. An older one that comes back last
 * is as stale as one that crossed a write, and the newer one is still coming,
 * so nothing is owed for it.
 *
 * A read dropped for a write is owed: it asked for something that has not
 * reached the screen. It is asked again once no write is out, so a dropped
 * read never leaves the screen behind for good.
 *
 * Two requests on their way at the same moment can reach the database in
 * either order, and each answer speaks only for itself. So when two were, the
 * board is read once after the last of them is answered. A write that waits
 * in a line is counted as out, but it is not on its way, so a line costs no
 * extra read.
 */

export type Reading = { readonly read: number; readonly wrote: number | null };

export type Writes = {
  /** A write goes out. Call what it gives back once it is answered, either way. */
  begin: () => () => void;
  /**
   * A request goes on its way. It counts as `begin` does, and when another
   * was on its way at the same moment, the board is read once after the
   * last of them is answered.
   */
  sending: () => () => void;
  /** A read goes out. Hand what it gives back to `keep` with the answer. */
  reading: () => Reading;
  /**
   * Whether the answer to that read may be drawn. When it may not because of
   * a write, the read is asked again as soon as no write is out.
   */
  keep: (reading: Reading) => boolean;
  /**
   * Whether no read went out after this one. A read that failed is owed only
   * then: a newer one is still coming.
   */
  newest: (reading: Reading) => boolean;
  /**
   * Whether no write was out at any moment while that read was, whatever
   * reads came after it. It owes nothing: a read nobody draws any more may
   * still carry a fact that is true.
   */
  clean: (reading: Reading) => boolean;
};

export function trackWrites(readAgain: () => void): Writes {
  let wrote = 0;
  let out = 0;
  let reads = 0;
  let owed = false;
  let flying = 0;
  let crossed = false;

  const settle = () => {
    if (out > 0 || !owed) return;
    owed = false;
    readAgain();
  };

  const begin = () => {
    wrote += 1;
    out += 1;
    let answered = false;
    return () => {
      if (answered) return;
      answered = true;
      wrote += 1;
      out -= 1;
      settle();
    };
  };

  return {
    begin,
    sending() {
      if (flying > 0) crossed = true;
      flying += 1;
      const answered = begin();
      let landed = false;
      return () => {
        if (landed) return;
        landed = true;
        flying -= 1;
        if (flying === 0 && crossed) {
          crossed = false;
          owed = true;
        }
        answered();
      };
    },
    reading() {
      reads += 1;
      return { read: reads, wrote: out > 0 ? null : wrote };
    },
    keep(reading) {
      if (reading.read !== reads) return false;
      if (reading.wrote === wrote) return true;
      owed = true;
      settle();
      return false;
    },
    newest(reading) {
      return reading.read === reads;
    },
    clean(reading) {
      return reading.wrote === wrote;
    },
  };
}

/** One write of a line. */
export type LineWrite<T> = {
  /** Sends the request, with `keepalive` when the tab is going. */
  send: (keepalive: boolean) => Promise<T>;
  /**
   * A write with the same slot replaces one that still waits in the line, so
   * the newer value goes at the end and both callers get its answer.
   */
  slot?: string;
  /** Whether a closing tab still sends it. */
  leaves?: boolean;
};

export type WriteLine = {
  /** Puts a write at the end of the key's line, and answers with its answer. */
  run: <T>(key: string, write: LineWrite<T>) => Promise<T>;
  /**
   * The tab is going: every write that still waits and leaves goes now, with
   * `keepalive`, in the order it was made. A write on its way already is not
   * sent again, and neither is one a leave before it sent.
   */
  leave: () => void;
};

type Waiting = {
  write: LineWrite<unknown>;
  /** The request, once it went. Set before it goes, as `markOf` marks a leave. */
  sent: Promise<unknown> | null;
  callers: { resolve: (value: unknown) => void; reject: (err: unknown) => void }[];
  answered: (() => void)[];
};

/*
 * Writes of one key go one at a time, in the order they were made: the next
 * goes once the one before is answered, either way. Two writes of one task on
 * their way at once can land the wrong way round, and the tab skips its own
 * echo, so nothing would put the screen right. Writes of different keys do
 * not wait for each other.
 *
 * A write is counted as out from the moment it joins the line, through
 * `begin`, so a read that lands while it waits does not draw the board
 * without it.
 */
export function writeLine(begin: () => () => void): WriteLine {
  const lines = new Map<string, Waiting[]>();

  const go = (key: string) => {
    const line = lines.get(key);
    const head = line?.[0];
    if (!line || !head) {
      lines.delete(key);
      return;
    }
    head.sent ??= head.write.send(false);
    const settle = (answer: (caller: Waiting["callers"][number]) => void) => {
      line.shift();
      for (const done of head.answered) done();
      for (const caller of head.callers) answer(caller);
      go(key);
    };
    head.sent.then(
      (value) => settle((caller) => caller.resolve(value)),
      (err: unknown) => settle((caller) => caller.reject(err)),
    );
  };

  return {
    run<T>(key: string, write: LineWrite<T>): Promise<T> {
      return new Promise<T>((resolve, reject) => {
        const line = lines.get(key) ?? [];
        const entry: Waiting = {
          write: write as LineWrite<unknown>,
          sent: null,
          callers: [{ resolve: resolve as (value: unknown) => void, reject }],
          answered: [begin()],
        };
        const older = write.slot
          ? line.findIndex((w) => !w.sent && w.write.slot === write.slot)
          : -1;
        if (older >= 0) {
          const [dropped] = line.splice(older, 1);
          entry.callers.unshift(...dropped.callers);
          entry.answered.push(...dropped.answered);
        }
        line.push(entry);
        lines.set(key, line);
        if (line.length === 1) go(key);
      });
    },
    leave() {
      for (const line of lines.values()) {
        for (const waiting of line) {
          if (waiting.sent || !waiting.write.leaves) continue;
          waiting.sent = waiting.write.send(true);
          /* Its answer is read when its turn comes; until then a refusal is
             not left unhandled. */
          waiting.sent.catch(() => undefined);
        }
      }
    },
  };
}
