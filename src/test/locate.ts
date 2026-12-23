import { expect } from "vitest";
import { page, type Locator } from "vitest/browser";

/* The three ways a component test finds a thing and waits on it. */

export const byTestId = (id: string) => page.getByTestId(id);

/** Waits until the locator matches nothing. */
export async function gone(locator: Locator) {
  await expect.element(locator).not.toBeInTheDocument();
}

/** Waits until the locator's text holds the words. */
export async function says(locator: Locator, words: string) {
  await expect.poll(() => locator.element().textContent ?? "").toContain(words);
}
