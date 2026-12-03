/*
 * The controls drawn inside a button, or inside anything that claims to be
 * one. ARIA makes the children of a button pictures, so a reader can neither
 * reach them nor press them; an empty answer is the only right one.
 */
const BUTTON = 'button, [role="button"]';
const CONTROL =
  'button, a[href], input, select, textarea, [role="button"], [role="switch"], [role="checkbox"], [role="link"], [tabindex]';

export function controlsInsideButtons(root: Element): Element[] {
  const buttons = [...(root.matches(BUTTON) ? [root] : []), ...root.querySelectorAll(BUTTON)];
  return buttons.flatMap((button) => [...button.querySelectorAll(CONTROL)]);
}
