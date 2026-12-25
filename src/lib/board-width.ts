/**
 * How wide one person draws the columns of one board. It is theirs, as an
 * order is: what fits one screen does not fit the next, so it lives in their
 * lens as `board: { width }` and never on the view.
 */
export const BOARD_WIDTH_MIN = 240;
export const BOARD_WIDTH_MAX = 400;
export const BOARD_WIDTH_STEP = 8;
export const BOARD_WIDTH_DEFAULT = 272;

/**
 * A width as the slider can stand on it: inside the range and on a step.
 * Anything that is not a number is the default.
 */
export function boardWidthOf(raw: unknown): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return BOARD_WIDTH_DEFAULT;
  const clamped = Math.min(Math.max(raw, BOARD_WIDTH_MIN), BOARD_WIDTH_MAX);
  const stepped =
    BOARD_WIDTH_MIN + Math.round((clamped - BOARD_WIDTH_MIN) / BOARD_WIDTH_STEP) * BOARD_WIDTH_STEP;
  return Math.min(stepped, BOARD_WIDTH_MAX);
}

/**
 * The width a lens row holds, read afresh every time, as its order is. A row
 * with no `board`, or one that holds junk, reads as the default.
 */
export function readLensBoardWidth(raw: unknown): number {
  if (!raw || typeof raw !== "object") return BOARD_WIDTH_DEFAULT;
  const board = (raw as { board?: unknown }).board;
  if (!board || typeof board !== "object" || Array.isArray(board)) return BOARD_WIDTH_DEFAULT;
  return boardWidthOf((board as { width?: unknown }).width);
}
