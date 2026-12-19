"use client";

import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";

type Open = { node: RefObject<HTMLElement | null>; close: RefObject<() => void> };

/* Every popover open now, in the order it opened. One listener on `document`
   answers Escape for all of them, because a listener each would close them
   all on one press: `stopPropagation` does not stop another listener on the
   same node, and the outer one was there first. */
const open: Open[] = [];

/** The one an Escape is for: the newest, or one drawn inside it. */
function innermost(): Open | undefined {
  let at = open.at(-1);
  for (let moved = true; at && moved;) {
    moved = false;
    const node = at.node.current;
    for (const other of open) {
      const inside = other.node.current;
      if (other !== at && node && inside && node.contains(inside)) {
        at = other;
        moved = true;
        break;
      }
    }
  }
  return at;
}

function onKey(event: KeyboardEvent) {
  /* A question inside the popover has taken the key back already. React's
     `stopPropagation` does not reach a native listener on `document`, so
     `preventDefault` is what says so. */
  if (event.key !== "Escape" || event.defaultPrevented) return;
  const at = innermost();
  if (!at) return;
  event.preventDefault();
  event.stopPropagation();
  at.close.current();
}

/** Closes a popover on an outside click or on Escape, the innermost first. */
export function useDismiss<T extends HTMLElement>(close: () => void, active: boolean) {
  const ref = useRef<T>(null);
  /* Most callers hand in a new `close` on every render. Read through a ref,
     it reaches the listeners without taking them off and putting them back
     each time the popover draws again. */
  const latest = useRef(close);
  useLayoutEffect(() => {
    latest.current = close;
  });

  useEffect(() => {
    if (!active) return;

    function onPointerDown(event: MouseEvent | TouchEvent) {
      if (ref.current && !ref.current.contains(event.target as Node)) latest.current();
    }

    const self: Open = { node: ref, close: latest };
    open.push(self);
    if (open.length === 1) document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("touchstart", onPointerDown);
    return () => {
      open.splice(open.indexOf(self), 1);
      if (open.length === 0) document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("touchstart", onPointerDown);
    };
  }, [active]);

  return ref;
}
