/**
 * Text cut at `max` UTF-16 units, never inside a character. `slice` counts
 * units, so a cut through an emoji kept half of it, a lone surrogate that
 * Postgres refuses in `jsonb`. The cut goes back one unit instead, so the
 * text is whole up to the limit.
 */
export function cutText(text: string, max: number): string {
  if (text.length <= max) return text;
  const last = text.charCodeAt(max - 1);
  const end = last >= 0xd800 && last <= 0xdbff ? max - 1 : max;
  return text.slice(0, end);
}
