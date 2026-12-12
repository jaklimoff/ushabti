"use client";

import { useEffect, useState } from "react";
import { elapsed } from "@/lib/run-state";

/**
 * The clock, refreshed every second. Only a card that carries a live run
 * mounts this, so a quiet board runs no timer at all.
 *
 * A run whose agent went silent needs the same clock: the board decides what
 * to call it from how long ago the agent last spoke, and that answer changes
 * while nothing else on the board does.
 *
 * A reading in minutes asks for a coarser tick with `every`: a second's tick
 * draws its reader sixty times for one change of words.
 */
export function useNow(live = true, every = 1000): number {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!live) return;
    const timer = setInterval(() => setNow(Date.now()), every);
    return () => clearInterval(timer);
  }, [live, every]);

  return now;
}

/** The time since a moment, as words. */
export function useElapsed(fromISO: string, live = true): string {
  return elapsed(fromISO, useNow(live));
}

/* `longAgo` reads minutes at the finest. A minute's tick could leave "just
   now" on screen for almost two minutes, so a quarter of one. */
export const MINUTE_TICK = 15_000;
