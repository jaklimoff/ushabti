"use client";

import { useCallback, useRef } from "react";

/**
 * Opens a task made by the composer only while the panel still shows what it
 * showed when the task was asked for.
 *
 * Leaving the composer by pressing a card makes the task and opens the card
 * in the same breath. The made task answers after the card has opened, and
 * opening it then would put it over the card that was pressed. So the open
 * task is read when the write starts, and the answer opens nothing once that
 * has changed.
 */
export function useOpenWhenStill<T>(
  openTaskId: string | null,
  onOpenTask: (task: T) => void,
): () => (task: T | null) => void {
  const now = useRef(openTaskId);
  now.current = openTaskId;
  const open = useRef(onOpenTask);
  open.current = onOpenTask;
  return useCallback(() => {
    const was = now.current;
    return (task) => {
      if (task && now.current === was) open.current(task);
    };
  }, []);
}
