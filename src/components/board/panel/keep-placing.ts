/** What the person does that ends the panel's own moving. */
const HANDS_ON = ["wheel", "touchstart", "pointerdown", "keydown"] as const;

/** How long the panel may go on placing, at most, while things still draw. */
const PLACING_MS = 10_000;

/**
 * Places something in the panel's scrolling part, and places it again each
 * time a part of the panel draws and moves it, until the person scrolls,
 * types or presses. The answer ends it sooner.
 */
export function keepPlacing(
  scroller: HTMLElement,
  put: () => void,
  { also = [], onHands }: { also?: Element[]; onHands?: (event: Event) => void } = {},
): () => void {
  put();
  const seen = new ResizeObserver(put);
  for (const part of [scroller, ...scroller.children, ...also]) seen.observe(part);
  const stop = () => {
    seen.disconnect();
    clearTimeout(timer);
    for (const kind of HANDS_ON) window.removeEventListener(kind, hands, true);
  };
  const hands = (event: Event) => {
    stop();
    onHands?.(event);
  };
  const timer = setTimeout(stop, PLACING_MS);
  for (const kind of HANDS_ON)
    window.addEventListener(kind, hands, { capture: true, passive: true });
  return stop;
}
