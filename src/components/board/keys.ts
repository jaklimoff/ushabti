import { useEffect, useRef } from "react";

/**
 * A shortcut listening on the window must not fire while somebody is typing.
 * Escape in the task panel and `/` for search both ask this, and they have
 * to agree — or a slash lands in the title of a task instead of opening
 * search, which is the sort of thing a person only forgives once.
 */
export function isTyping(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null;
  if (!element) return false;
  /* A box that a key just closed is already off the page when the key reaches
     the window, and WebKit then calls it not editable. CodeMirror's box is
     still inside its editor, so that is asked too. A slider takes no words:
     its keys are arrows, so Escape after touching one still closes a drawer. */
  return (
    (element.tagName === "INPUT" && (element as HTMLInputElement).type !== "range") ||
    element.tagName === "TEXTAREA" ||
    element.isContentEditable ||
    !!element.closest?.(".cm-editor")
  );
}

/**
 * A plain key that works from anywhere on the board: `/` for search,
 * `n` for a new task. It is a printable character, so it belongs to whatever
 * field has the focus first, and it stays out of the task panel, whose keys
 * are the panel's own. A modifier turns it into somebody else's shortcut.
 * A handler that returns `false` did not take the key.
 */
export function useShortcut(key: string, handler: () => boolean | void) {
  const latest = useRef(handler);
  latest.current = handler;
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key !== key || event.metaKey || event.ctrlKey || event.altKey) return;
      if (isTyping(event.target)) return;
      if ((event.target as HTMLElement | null)?.closest?.("aside")) return;
      /* Another handler answered the key, as a drawer does when Escape puts
         it away. Its answer can already have drawn the board again, so what
         this one would read from the render is no longer the key's. */
      if (event.defaultPrevented) return;
      /* `false` leaves the key to the next handler that hears it. */
      if (latest.current() === false) return;
      event.preventDefault();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [key]);
}

/** What the palette's New task rings, so a view answers it as it answers `n`. */
export const NEW_TASK = "ushabti:new-task";

/**
 * What `n` does on a view: open its composer. The palette's New task rings
 * the same handler, so the two cannot disagree about where a task is made.
 * A view whose `n` makes nothing does not call this, and the palette leaves
 * New task off there.
 */
export function useNewTask(handler: () => boolean | void) {
  useShortcut("n", handler);
  const latest = useRef(handler);
  latest.current = handler;
  useEffect(() => {
    const ring = () => void latest.current();
    window.addEventListener(NEW_TASK, ring);
    return () => window.removeEventListener(NEW_TASK, ring);
  }, []);
}

/**
 * When the task panel closes, the focus goes back to the board's cursor, on
 * the task that was open. The panel lies over the canvas and not inside it,
 * so it cannot do this itself, and the cursor is already the one thing that
 * says which card holds the focus — a second way to remember a card would
 * soon disagree with it.
 *
 * Only a focus that has nowhere to be is taken. A panel closed by a click on
 * another card leaves the focus where that click put it.
 */
export function useCursorBack(openTaskId: string | null, back: (taskId: string) => void) {
  const was = useRef(openTaskId);
  const latest = useRef(back);
  useEffect(() => {
    latest.current = back;
  });
  useEffect(() => {
    const closed = was.current;
    was.current = openTaskId;
    if (!closed || openTaskId) return;
    const at = document.activeElement;
    if (at && at !== document.body) return;
    latest.current(closed);
  }, [openTaskId]);
}
