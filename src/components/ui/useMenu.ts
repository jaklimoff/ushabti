"use client";

import { useCallback, useEffect, useRef } from "react";
import { useDismiss } from "./useDismiss";

const ITEM = "[role=menuitem]:not([disabled])";

/** The next item a key moves to, or -1 for a key a menu does not take. */
export function menuStep(key: string, index: number, count: number): number {
  if (count === 0) return -1;
  if (key === "ArrowDown") return index < 0 ? 0 : Math.min(count - 1, index + 1);
  if (key === "ArrowUp") return index < 0 ? count - 1 : Math.max(0, index - 1);
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  return -1;
}

/**
 * A menu a button opens: the first item takes the focus on open, the arrows,
 * Home and End walk the items, and Escape or an outside click closes it. A
 * close from inside hands the focus back to the button, so the keyboard does
 * not land on the page.
 */
export function useMenu<W extends HTMLElement = HTMLDivElement>(
  open: boolean,
  setOpen: (open: boolean) => void,
) {
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const close = useCallback(() => {
    const inside = menu.current?.contains(document.activeElement) ?? false;
    setOpen(false);
    if (inside) trigger.current?.focus();
  }, [setOpen]);
  const wrap = useDismiss<W>(close, open);

  useEffect(() => {
    if (open) menu.current?.querySelector<HTMLElement>(ITEM)?.focus();
  }, [open]);

  const walk = useCallback((e: React.KeyboardEvent) => {
    const items = [...(menu.current?.querySelectorAll<HTMLElement>(ITEM) ?? [])];
    const next = menuStep(
      e.key,
      items.indexOf(document.activeElement as HTMLElement),
      items.length,
    );
    if (next < 0) return;
    e.preventDefault();
    items[next]?.focus();
  }, []);

  return { trigger, menu, wrap, close, walk };
}
