import { useEffect, useState } from "react";
import { keepPlacing } from "./keep-placing";

/*
 * The panel's tab row sticks to both edges of the scrolling part, so it is
 * on screen however long the description is. A stuck row counts as in view,
 * so nothing here scrolls by the row itself: it scrolls by the tab panel
 * under it, which never sticks.
 */

function partsOf(panel: HTMLElement | null) {
  const scroller = panel?.closest<HTMLElement>("[data-panel-scroll]");
  const row = panel?.previousElementSibling as HTMLElement | null | undefined;
  if (!panel || !scroller || row?.getAttribute("role") !== "tablist") return null;
  return { scroller, row };
}

/** True while the row's own place is below what the scrolling part shows. */
function standsBelow(panel: HTMLElement, scroller: HTMLElement): boolean {
  const view = scroller.getBoundingClientRect();
  const bottom = view.top + scroller.clientTop + scroller.clientHeight;
  return panel.getBoundingClientRect().top > bottom + 0.5;
}

/** How far the scrolling part has to go, no further than the content goes. */
function wayLeft(panel: HTMLElement, scroller: HTMLElement, row: HTMLElement): number {
  const top = scroller.getBoundingClientRect().top + scroller.clientTop;
  const way = panel.getBoundingClientRect().top - top - row.offsetHeight;
  return Math.min(way, scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop);
}

const GLIDE_MS = 400;

/** The most one frame moves the glide on, so a slow frame is not a jump. */
const FRAME_MS = 50;

/** The part of the way still ahead at this moment of the glide, from 1 to 0. */
function ahead(ms: number): number {
  const t = Math.min(Math.max(ms / GLIDE_MS, 0), 1);
  return t < 0.5 ? 1 - 4 * t ** 3 : 4 * (1 - t) ** 3;
}

/** Brings the row to the top. Without `always`, only from the bottom edge. */
export type BringTabs = (always?: boolean) => void;

function tabBringer(ids: string) {
  /** The next frame of the start or of the glide; 0 when nothing moves. */
  let frame = 0;
  let stopPlacing: (() => void) | null = null;
  /** Set while a press on the row itself, which cut the way short, is on its
      way to open its tab. */
  let cut: AbortController | null = null;

  const find = () => {
    const panel = document.getElementById(`${ids}-tabpanel`);
    const parts = partsOf(panel);
    return panel && parts ? { panel, ...parts } : null;
  };

  const uncut = () => {
    cut?.abort();
    cut = null;
  };

  /* Not the place it stopped at: lines that draw above move the scroll too. */
  const cutShort = () => {
    uncut();
    cut = new AbortController();
    for (const kind of ["wheel", "pointerdown", "keydown"])
      window.addEventListener(kind, uncut, {
        capture: true,
        passive: true,
        signal: cut.signal,
      });
  };

  const stop = () => {
    cancelAnimationFrame(frame);
    frame = 0;
    stopPlacing?.();
    stopPlacing = null;
  };

  /*
   * Not the browser's smooth scroll. Chromium ends one where the content ended
   * when it began, and does not always stop one on request. Here each frame
   * measures the way afresh, so nothing it aims at can be old.
   */
  const glide = () => {
    let last: number | null = null;
    let gone = 0;
    let before = 1;
    const step = (now: number) => {
      frame = 0;
      const at = find();
      if (!at) return;
      gone += Math.min(now - (last ?? now), FRAME_MS);
      last = now;
      const after = ahead(gone);
      const way = wayLeft(at.panel, at.scroller, at.row);
      at.scroller.scrollTop += way * (1 - after / before);
      before = after;
      if (after > 0) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
  };

  const jump = () => {
    /* The glide sees what grew by itself. */
    const at = frame === 0 && find();
    if (!at) return;
    const way = wayLeft(at.panel, at.scroller, at.row);
    if (Math.abs(way) >= 1) at.scroller.scrollTop += way;
  };

  const bring: BringTabs = (always = false) => {
    /* A second press on the row stops the first one part of the way, where the
       row may no longer stand at the bottom. It goes on from there. */
    const goOn = always || cut !== null || frame !== 0;
    uncut();
    stop();
    /* After the tab's content is drawn, so the way is measured with it. */
    frame = requestAnimationFrame(() => {
      frame = 0;
      const at = find();
      if (!at || (!goOn && !standsBelow(at.panel, at.scroller))) return;
      /* The stylesheet's reduced-motion rule does not reach a scroll from script. */
      const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      if (!still) glide();
      stopPlacing = keepPlacing(at.scroller, jump, {
        onHands: (event) => {
          if (frame !== 0 && at.row.contains(event.target as Node)) cutShort();
          stop();
        },
      });
    });
  };

  const end = () => {
    stop();
    uncut();
  };

  return { bring, end };
}

/**
 * Brings the row of these tabs to the top of the scrolling part, or as far
 * as the content goes. Without `always`, only while the row stands at the
 * bottom: a row in its place or at the top is already where the tab is.
 *
 * The editor only guesses the height of wrapped lines it has not drawn, and
 * draws them as the panel scrolls past. So the row is aimed at again each time
 * the content grows, until the person acts or another task opens.
 */
export function useBringTabs(ids: string, taskId: string): BringTabs {
  const [tabs] = useState(() => tabBringer(ids));
  useEffect(() => tabs.end, [tabs, taskId]);
  return tabs.bring;
}

/**
 * How far a box in the scrolling part keeps its caret from either edge, for
 * an editor that scrolls by its own margins and not by `scroll-padding`.
 */
export function tabRowMargins(inside: Element): { top: number; bottom: number } {
  const scroller = inside.closest<HTMLElement>("[data-panel-scroll]");
  const row = scroller?.querySelector<HTMLElement>(':scope > [role="tablist"]');
  const h = row?.offsetHeight ?? 0;
  return { top: h, bottom: h };
}
