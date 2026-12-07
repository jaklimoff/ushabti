import { expect } from "vitest";
import { userEvent } from "vitest/browser";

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
