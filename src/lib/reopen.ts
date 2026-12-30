"use client";

/*
 * A stream that comes back after it is closed for good.
 *
 * An EventSource reconnects by itself after a dropped socket, but a reconnect
 * that meets anything but a 200 closes it for good: that is the spec. While
 * the server restarts for a deploy the ingress answers 502 or 503, so every
 * open tab went quiet until somebody reloaded it. So a source that is closed
 * opens a new one after a wait that grows and is jittered, so a hundred tabs
 * do not all knock in the same second. The wait starts over once a source
 * says `ready`, which is also where its page reads what it missed.
 */

/** The first wait, and the longest. */
const FIRST_MS = 2_000;
const LONGEST_MS = 30_000;
/** `EventSource.CLOSED`, which a stand-in for the class may not carry. */
const CLOSED = 2;

/**
 * How long to wait before the next try, counted from 0. Half of it is
 * jitter: the wait lands between half and the whole of the step.
 */
export function backoff(attempt: number, random: () => number = Math.random): number {
  const step = Math.min(LONGEST_MS, FIRST_MS * 2 ** Math.max(0, attempt));
  return Math.round(step / 2 + (step / 2) * random());
}

/** How long a hidden tab keeps its stream before it gives it back. */
export const HIDDEN_GIVE_BACK_MS = 10_000;

/**
 * Whether the tab is hidden, and a way to hear when that changes. A test in
 * Node has no `document`, so it hands its own.
 */
export type Seen = {
  hidden: () => boolean;
  listen: (changed: () => void) => () => void;
};

/** The tab's own, or a tab that is always shown where there is no document. */
export const tabSeen: Seen = {
  hidden: () => typeof document !== "undefined" && document.visibilityState === "hidden",
  listen(changed) {
    if (typeof document === "undefined") return () => {};
    document.addEventListener("visibilitychange", changed);
    return () => document.removeEventListener("visibilitychange", changed);
  },
};

/**
 * Opens a source with `open`, hands it to `attach`, and opens another when
 * it is closed for good. `attach` gives back what lets the source go; the new
 * source is attached before the old one is let go, so a page that lends its
 * stream lends the new one without a moment of lending none. Gives back what
 * stops it all.
 *
 * A browser holds six HTTP/1.1 connections to one host, and every tab's
 * stream holds one, so a seventh tab hung and took the rest with it. A tab
 * hidden for `HIDDEN_GIVE_BACK_MS` closes its source, and a tab that is
 * hidden when it would open one waits. Either opens a new one the moment it
 * is shown, and its page reads on that source's `ready`. A closed source stays
 * attached until the next one is, as after an error, so a page that lent it
 * lends nothing else meanwhile and the sidebar opens no stream of its own.
 * `away` is told each time the tab is left with no stream on purpose.
 */
export function keepOpen(
  open: () => EventSource,
  attach: (source: EventSource) => () => void,
  { seen = tabSeen, away }: { seen?: Seen; away?: () => void } = {},
): () => void {
  let attempt = 0;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let giveBack: ReturnType<typeof setTimeout> | null = null;
  let source: EventSource | null = null;
  let detach: (() => void) | null = null;
  /* No source is open, on purpose: the next one waits for the tab to show. */
  let given = false;

  const rest = () => {
    given = true;
    away?.();
  };

  const start = () => {
    timer = null;
    if (stopped) return;
    if (seen.hidden()) {
      if (!given) {
        source?.close();
        rest();
      }
      return;
    }
    given = false;
    const next = open();
    const nextDetach = attach(next);
    const old = detach;
    source = next;
    detach = nextDetach;
    old?.();
    next.addEventListener("ready", () => {
      attempt = 0;
    });
    next.addEventListener("error", () => {
      /* CONNECTING is the source trying again by itself; only CLOSED is for good. */
      if (stopped || source !== next || next.readyState !== CLOSED) return;
      if (timer || given) return;
      timer = setTimeout(start, backoff(attempt));
      attempt += 1;
    });
  };

  const changed = () => {
    if (stopped) return;
    if (seen.hidden()) {
      if (given || giveBack) return;
      giveBack = setTimeout(() => {
        giveBack = null;
        if (stopped || !seen.hidden() || given) return;
        if (timer) clearTimeout(timer);
        timer = null;
        source?.close();
        rest();
      }, HIDDEN_GIVE_BACK_MS);
      return;
    }
    if (giveBack) clearTimeout(giveBack);
    giveBack = null;
    if (!given) return;
    if (timer) clearTimeout(timer);
    start();
  };
  const unlisten = seen.listen(changed);
  start();

  return () => {
    stopped = true;
    unlisten();
    if (timer) clearTimeout(timer);
    if (giveBack) clearTimeout(giveBack);
    detach?.();
    source?.close();
  };
}
