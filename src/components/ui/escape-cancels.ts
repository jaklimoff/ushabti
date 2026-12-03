"use client";

import { useState } from "react";

/** What a control looked like, so a copy of it drawn again can be found. */
type Asker = {
  node: HTMLElement;
  tag: string;
  label: string | null;
  testId: string | null;
  text: string;
};

function describe(node: Element | null): Asker | null {
  if (!(node instanceof HTMLElement) || node === document.body) return null;
  return {
    node,
    tag: node.tagName,
    label: node.getAttribute("aria-label"),
    testId: node.getAttribute("data-testid"),
    text: node.textContent ?? "",
  };
}

function sameAs(asker: Asker, node: HTMLElement) {
  return (
    node.getAttribute("aria-label") === asker.label &&
    node.getAttribute("data-testid") === asker.testId &&
    (node.textContent ?? "") === asker.text
  );
}

/* The control that asked is usually gone: the question took its place, and
   the cancel draws it again as a new element. So it is looked for, by what it
   looked like, inside the nearest part of the page that outlived the
   question. A control it cannot find leaves the focus where it falls. */
function giveBack(asker: Asker | null, around: HTMLElement[]) {
  if (!asker) return;
  if (asker.node.isConnected) {
    asker.node.focus();
    return;
  }
  const home = around.find((node) => node.isConnected);
  if (!home) return;
  for (const node of home.querySelectorAll<HTMLElement>(asker.tag)) {
    if (sameAs(asker, node)) {
      node.focus();
      return;
    }
  }
}

/**
 * Escape inside a question cancels that question and does nothing else. The
 * drawers close on an Escape that reaches the window, so the key stops here,
 * and the focus goes back to the control that asked.
 *
 * The asker is read as the question is first drawn: the press that raised it
 * has not yet let the control go.
 */
export function useEscapeCancels(cancel: () => void) {
  const [asker] = useState(() =>
    typeof document === "undefined" ? null : describe(document.activeElement),
  );
  return (event: React.KeyboardEvent<HTMLElement>) => {
    if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    const around: HTMLElement[] = [];
    for (let at = event.currentTarget.parentElement; at; at = at.parentElement) around.push(at);
    cancel();
    requestAnimationFrame(() => giveBack(asker, around));
  };
}
