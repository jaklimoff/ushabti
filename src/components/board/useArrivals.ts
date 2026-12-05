"use client";

import { useEffect, useRef } from "react";

/** A little longer than the card's own rise, so the class never cuts it short. */
export const ARRIVAL_MS = 400;

/**
 * The tasks that reached the board while somebody watched it.
 *
 * Everything the first paint drew is already in place, so only an id the board
 * has never held counts. It counts for a moment and no longer: a card that
 * moves to another column mounts again there, and must not rise a second time.
 * It reads every task of the board and not what a filter shows, so a card a
 * filter lets back in is not new.
 */
export function useArrivals(ids: readonly string[]): ReadonlySet<string> {
  const known = useRef<Set<string> | null>(null);
  const fresh = useRef<ReadonlySet<string>>(new Set());
  const due = useRef<string[]>([]);

  if (known.current === null) {
    known.current = new Set(ids);
  } else {
    const landed = ids.filter((id) => !known.current!.has(id));
    if (landed.length > 0) {
      for (const id of landed) known.current.add(id);
      fresh.current = new Set([...fresh.current, ...landed]);
      due.current.push(...landed);
    }
  }

  /* No cleanup: a timer that outlives the board only forgets an id. */
  useEffect(() => {
    if (due.current.length === 0) return;
    const gone = due.current;
    due.current = [];
    setTimeout(() => {
      const next = new Set(fresh.current);
      for (const id of gone) next.delete(id);
      fresh.current = next;
    }, ARRIVAL_MS);
  });

  return fresh.current;
}
