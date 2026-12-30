/*
 * The open card stands beside its panel. The panel lies over the right of the
 * board, so the board keeps room past its last column as wide as the panel
 * is, and a card brought into view stops short of that room.
 */

/** Between a card and the panel: the board's own padding. */
const GAP = 12;
/** From here down the panel covers the board, as `panel.module.css` says. */
const COVERS = "(max-width: 900px)";
const ROOM = "--drawer-room";
const KEPT = "--kept-room";

/** The one way a card comes into view: as far as it must, and no further. */
export function bringCard(card: HTMLElement) {
  card.scrollIntoView({ block: "nearest", inline: "nearest" });
}

export function cardIn(root: HTMLElement | null, taskId: string) {
  return root?.querySelector<HTMLElement>(`[data-task-id="${taskId}"]`) ?? null;
}

const covers = () => window.matchMedia(COVERS).matches;

/* The panel is drawn beside the canvas and not inside it, so it finds the
   canvas through the shell that holds both. A list has none. */
const canvasOf = (shell: HTMLElement | null) =>
  shell?.querySelector<HTMLElement>('[data-testid="board-canvas"]') ?? null;

/** Makes the board's room as wide as the panel is. */
export function makeRoom(panel: HTMLElement, width: number) {
  const shell = panel.parentElement;
  if (covers()) shell?.style.removeProperty(ROOM);
  else shell?.style.setProperty(ROOM, `${width + GAP}px`);
}

/** Brings the card of the task that opened out from under its panel. A card
    that is not drawn, folded or filtered away, moves nothing. */
export function showBeside(panel: HTMLElement, taskId: string) {
  if (covers()) return;
  const card = cardIn(canvasOf(panel.parentElement), taskId);
  if (card) bringCard(card);
}

/** How much of the room past the last column is on screen. */
function roomInView(canvas: HTMLElement): number {
  if (canvas.scrollLeft <= 0) return 0;
  const room = parseFloat(getComputedStyle(canvas).paddingRight);
  return Math.ceil(canvas.scrollLeft + canvas.clientWidth - (canvas.scrollWidth - room));
}

/**
 * Gives the panel's room back as it goes. Taken whole, the room under a board
 * scrolled to its end would pull the board back by itself, so the part on
 * screen stays until somebody scrolls away from it. Called before the board
 * is laid out without the panel, or the scroll is already lost.
 */
export function leaveRoom(shell: HTMLElement | null) {
  const canvas = canvasOf(shell);
  const inView = canvas && !covers() ? roomInView(canvas) : 0;
  shell?.style.removeProperty(ROOM);
  if (!canvas || inView <= GAP) return;

  canvas.style.setProperty(KEPT, `${inView}px`);
  const onScroll = () => {
    if (roomInView(canvas) > GAP) return;
    canvas.style.removeProperty(KEPT);
    canvas.removeEventListener("scroll", onScroll);
  };
  canvas.addEventListener("scroll", onScroll);
}
