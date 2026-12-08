import { expect } from "vitest";
import { userEvent, type Locator } from "vitest/browser";

/*
 * A key goes to the frame the page holds its focus in, not to the element
 * a test focused. A test runs in an iframe, and `element.focus()` inside it
 * moves the iframe's active element even while the page's focus is outside
 * the frame. Vitest's `userEvent.keyboard` calls `window.focus()` only when
 * nothing in the frame is focused, so after a plain `.focus()` it trusts the
 * frame and sends the key to wherever the page's focus is. Under the full
 * suite's load that is not the frame, and the key is lost with no error.
 *
 * So the frame is focused first, then the element, and the key waits until
 * the page says both: `document.hasFocus()` is true only in the frame that
 * holds the page's focus.
 */
export async function focusForKeys(element: HTMLElement) {
  window.focus();
  element.focus();
  await expect.poll(() => document.hasFocus() && document.activeElement === element).toBe(true);
}

/** Focuses the element for the keyboard, then sends the keys to it. */
export async function keysOn(element: HTMLElement, keys: string) {
  await focusForKeys(element);
  await userEvent.keyboard(keys);
}

/**
 * Sends the keys until `landed` says they did, at most three times. Under the
 * full suite's load the page's focus can still leave the frame between the
 * check above and the key, and the key is lost with nothing to say so. A key
 * is sent again only while `landed` is false after a whole second, so a key
 * that did land and is slow to show is not sent twice in the usual case;
 * pass a `landed` that a second key could not fool where that matters.
 */
export async function keysUntil(
  element: HTMLElement,
  keys: string,
  landed: () => boolean,
): Promise<void> {
  for (let tries = 0; tries < 3; tries += 1) {
    await keysOn(element, keys);
    const until = Date.now() + 1000;
    while (Date.now() < until) {
      if (landed()) return;
      await new Promise((r) => setTimeout(r, 25));
    }
  }
}

/**
 * Resolves once the frame has drawn twice. A frame's `resize` event is not
 * sent when its size changes but in the next frame it draws. The frame before
 * a test file in the same session may have set another viewport, so the
 * frame a file starts in can still owe a `resize` from that when its first
 * test is already pressing keys.
 */
export function frameDrawn(): Promise<void> {
  return new Promise((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
  );
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Lifts a dnd-kit grip with Space, moves it with one arrow, and puts it down.
 *
 * dnd-kit's keyboard sensor cancels a lift on any `resize` of the window, and
 * it adds its own keydown listener a `setTimeout` after the lift. A resize
 * that lands in between cancels the lift before that listener exists, and the
 * timer adds it anyway, with nothing left to take it off. From then on every
 * Space lifts the card and that orphan puts it straight down, so no number of
 * Spaces lifts it. So the frame is drawn first, which sends any `resize` it
 * owes before the first key.
 *
 * The lift is waited for, then the move: dnd-kit measures the cards in the
 * frame after the lift, which nothing on the page says.
 */
export async function keyboardDrag(grip: Locator, arrow: string) {
  const el = grip.element() as HTMLElement;
  await frameDrawn();
  await keysUntil(el, " ", () => el.getAttribute("aria-pressed") === "true");
  await expect.element(grip).toHaveAttribute("aria-pressed", "true");
  await pause(50);
  const before = el.getBoundingClientRect();
  await keysOn(el, arrow);
  await expect
    .poll(() => {
      const now = el.getBoundingClientRect();
      return Math.abs(now.x - before.x) + Math.abs(now.y - before.y);
    })
    .toBeGreaterThan(8);
  await keysOn(el, " ");
}
