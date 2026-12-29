"use client";

import { ButtonLink } from "./Button";
import { CONTENT_ID } from "./content-id";
import styles from "./ui.module.css";

/** The card or row that is the board's one tab stop, if the page draws one. */
const CURSOR = '[data-task-id][tabindex="0"]';

/**
 * Puts the focus in the page's content. On a board or a list that is the
 * cursor, so the skip link adds no second stop. Anywhere else it is the
 * content's own box, so the next Tab goes to the first control in it.
 */
export function focusContent() {
  const main = document.getElementById(CONTENT_ID);
  if (!main) return;
  const cursor = main.querySelector<HTMLElement>(CURSOR);
  if (cursor) return cursor.focus();
  /* The board's `main` lays nothing out, and a box that is not drawn takes no
     focus, so there it is the canvas inside it. */
  const box = [main, ...main.querySelectorAll<HTMLElement>("*")].find(
    (el) => el.getClientRects().length > 0,
  );
  if (!box) return;
  if (!box.hasAttribute("tabindex")) {
    /* Only for this visit: left on, a click on the ground would take the
       focus too. `globals.css` draws no ring round a box so marked. */
    box.tabIndex = -1;
    box.dataset.landed = "";
    box.addEventListener(
      "blur",
      () => {
        box.removeAttribute("tabindex");
        delete box.dataset.landed;
      },
      { once: true },
    );
  }
  box.focus();
}

/**
 * The first stop of every signed-in page: past the sidebar and the bars, into
 * the content. It moves the focus itself, because the address of a board is
 * the board's to write; the `href` is for a page whose scripts are not here.
 */
export function SkipLink() {
  return (
    <ButtonLink
      href={`#${CONTENT_ID}`}
      className={styles.skip}
      onClick={(event) => {
        event.preventDefault();
        focusContent();
      }}
    >
      Skip to content
    </ButtonLink>
  );
}
