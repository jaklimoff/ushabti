/**
 * The Enter that sends a box, and never the one that ends a word.
 *
 * A Japanese or Chinese keyboard builds a word in the box and takes an Enter
 * to settle it. That Enter reaches the page as a keydown too: with
 * `isComposing` set in most browsers, and in Safari just after the word ends,
 * with only the old key code 229 to say so. Neither is a person asking to
 * submit, so every box of the board asks this before it does.
 */

type Keyed = { key: string; isComposing?: boolean; keyCode?: number };

export function composing(event: Keyed | { nativeEvent: Keyed }): boolean {
  const native = "nativeEvent" in event ? event.nativeEvent : event;
  return native.isComposing === true || native.keyCode === 229;
}

export function isEnter(event: { key: string } & (Keyed | { nativeEvent: Keyed })): boolean {
  return event.key === "Enter" && !composing(event);
}
