"use client";

import { useEffect, useLayoutEffect, useRef } from "react";

/** Closes a popover on an outside click or on Escape. */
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
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.stopPropagation();
        latest.current();
      }
    }

    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("touchstart", onPointerDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("touchstart", onPointerDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [active]);

  return ref;
}
