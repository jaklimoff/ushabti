"use client";

import { useEffect } from "react";

/**
 * The blur a step inside the app never sends.
 *
 * Back, Forward and a press that opens another task take a box away while it
 * still has the focus. A removed box raises no blur, and a step inside the
 * app raises no `pagehide`, so what it held was lost with nothing on screen
 * to say so. The answer is the box's own blur, raised before the step: each
 * box already says on blur what it saves, and Escape already tells its blur
 * to save nothing. Nothing is sent from an unmount, because a box closed by
 * Escape would then save the words it threw away.
 *
 * While that blur runs, `isSteppingAway()` is true. A box that makes a new
 * thing on blur, as a new checklist item, reads it and makes nothing: words
 * that were never added are not an edit, and a step is not a press of Add.
 */

let stepping = false;

/** Whether the blur now running was raised by a step away. */
export function isSteppingAway(): boolean {
  return stepping;
}

/** A box that takes words, and so owes a save when it loses the focus. */
function takesWords(el: Element): el is HTMLElement {
  if (!(el instanceof HTMLElement)) return false;
  if (el.isContentEditable || el instanceof HTMLTextAreaElement) return true;
  if (!(el instanceof HTMLInputElement)) return false;
  return !["checkbox", "radio", "button", "submit", "reset", "file", "range", "color"].includes(
    el.type,
  );
}

/** Blurs the box that has the focus, as the step away it comes before. */
export function blurBeforeStep(): void {
  const focused = document.activeElement;
  if (!focused || !takesWords(focused)) return;
  stepping = true;
  try {
    focused.blur();
  } finally {
    stepping = false;
  }
}

/* One listener for the page, however many boxes ask, and it is never taken
   away. Next answers a step in its own popstate listener and draws the next
   page there and then, which unmounts the page that asked: a listener added
   and removed with the boxes was gone before the step reached it. So it is
   added when this module loads, before Next adds its own. Where the browser
   has the Navigation API, its `navigate` event of a traverse comes before
   any popstate, and the blur is raised there; the popstate is the fallback,
   and a second blur finds nothing focused. */
type Traverse = { navigationType?: string };
type Navigation = {
  addEventListener(type: "navigate", listener: (event: Traverse) => void): void;
};
let listening = false;
function listen() {
  if (listening || typeof window === "undefined") return;
  listening = true;
  window.addEventListener("popstate", () => blurBeforeStep(), true);
  const navigation = (window as Window & { navigation?: Navigation }).navigation;
  navigation?.addEventListener("navigate", (event) => {
    if (event.navigationType === "traverse") blurBeforeStep();
  });
}
listen();

/** Back and Forward blur the focused box first. */
export function useBlurOnStep(): void {
  useEffect(listen, []);
}
