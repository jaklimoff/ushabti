"use client";

import { PickBar } from "./lazy-parts";
import { useBoard } from "./store";
/* The bar's value control left the first load, and its sheet stays in it.
   Its sheet is shared with Settings, and taken off the board it moved the
   CSS chunking's grouping: the sign-in page began to load the account
   page's rules. Kept here, every page but the board loads what it did. */
import "./controls/controls.module.css";

/**
 * What is picked, and the one thing you can do to all of it.
 *
 * It sits in the top bar beside the search box, and only while something is
 * picked. Not in the view strip: the strip holds what belongs to a view, and a
 * handful of cards picked for a moment belongs to nobody but the person who
 * picked them.
 *
 * **Set…** is the filter's own two-step question — which property, then what
 * about it — and the second step is the control the task panel already sets a
 * value with. **Archive** takes the cards off the board, so the bar itself
 * becomes the question first, the way a column header does. Nothing here is a
 * dialog, and the board behind it never moves out of the way.
 */
export function Selection({ drawerOpen }: { drawerOpen: boolean }) {
  const { picked } = useBoard();
  /* The bar is unmounted while nothing is picked rather than hidden, so a
     question half asked or a menu left open cannot be waiting underneath the
     next pick. A filter that empties the bar takes both away with it. */
  if (picked.length === 0) return null;
  /* The bar comes in its own chunk, so a board's first load leaves it out. */
  return <PickBar drawerOpen={drawerOpen} />;
}
