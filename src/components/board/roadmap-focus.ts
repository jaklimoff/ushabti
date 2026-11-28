/** Where the cursor goes back to when the panel a bar opened closes. It sits
    apart from the roadmap canvas, so a board that imports it does not carry
    the canvas. */
export function focusBar(optionId: string) {
  document
    .querySelector<HTMLElement>(
      `[data-testid="roadmap-bar"][data-option="${CSS.escape(optionId)}"]`,
    )
    ?.focus();
}
