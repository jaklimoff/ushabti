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

/**
 * Brings the row of these tabs to the top of the scrolling part, or as far
 * as the content goes. Without `always`, only while the row stands at the
 * bottom: a row in its place or at the top is already where the tab is.
 */
export function bringTabs(ids: string, always = false): void {
  const panel = document.getElementById(`${ids}-tabpanel`);
  const parts = partsOf(panel);
  if (!panel || !parts) return;
  const { scroller, row } = parts;
  if (!always && !standsBelow(panel, scroller)) return;
  const view = scroller.getBoundingClientRect();
  const by = panel.getBoundingClientRect().top - view.top - scroller.clientTop - row.offsetHeight;
  /* The stylesheet's reduced-motion rule does not reach a scroll from script. */
  const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  scroller.scrollTo({ top: scroller.scrollTop + by, behavior: still ? "auto" : "smooth" });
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
