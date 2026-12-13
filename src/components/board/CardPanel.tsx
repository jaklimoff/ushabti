"use client";

import { useEffect, useRef, useState } from "react";
import { CardEditor } from "@/components/settings/CardViewPanel";
import { Button, IconButton } from "@/components/ui/Button";
import { ConfirmRow, useConfirm } from "@/components/ui/ConfirmRow";
import {
  BOARD_WIDTH_DEFAULT,
  BOARD_WIDTH_MAX,
  BOARD_WIDTH_MIN,
  BOARD_WIDTH_STEP,
} from "@/lib/board-width";
import { drawsCards } from "@/lib/types";
import { isTyping } from "./keys";
import { useBoard, useBoardActions } from "./store";
import styles from "./panel.module.css";

/** "A", "A and B", "A, B and C". */
function namesSaid(names: string[]): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/**
 * The Layout drawer: how the open view is drawn, starting with its card. The
 * card editor sits beside the board it arranges. One board card on the
 * stand-in task sits above it, because the cards behind may hold too little
 * to show a row, and the drawing alone reads as a card twice their size. It
 * edits the open view's card, or the project's when asked to,
 * through the same store calls the Settings page makes, so no new route.
 */
export function CardPanel({ onClose }: { onClose: () => void }) {
  const { data, view, resetCardView } = useBoard();
  /* The default is edited for one view at a time: another view opens on its
     own card again, without an effect to put it back. */
  const [onDefault, setOnDefault] = useState<string | null>(null);
  const confirm = useConfirm();
  const panelRef = useRef<HTMLElement>(null);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      /* A lifted chip puts itself back on Escape, and an open chip menu
         closes on it; both have answered the key already. */
      if (event.key !== "Escape" || event.defaultPrevented || isTyping(event.target)) return;
      /* The key is answered: the picks behind the drawer stay for the next one. */
      event.preventDefault();
      onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    panelRef.current?.focus();
  }, []);

  if (!view || !drawsCards(view.kind)) return null;

  const own = view.cardView != null;
  const project = onDefault === view.id && !own;
  /* The other views that draw the default, so the line names who else a
     change to it reaches. A roadmap draws no card. */
  const others = data.views
    .filter((v) => v.id !== view.id && drawsCards(v.kind) && v.cardView == null)
    .map((v) => v.name);

  const note = (
    <div className={styles.cardPanelNote} data-testid="card-panel-note">
      {confirm.asking ? (
        <ConfirmRow
          question={`Use the default for ${view.name}? Its own card goes, and it draws the default again.`}
          confirmLabel="Yes, use the default"
          onConfirm={() => confirm.confirm(() => void resetCardView(view.id))}
          onCancel={confirm.cancel}
        />
      ) : project ? (
        <>
          <span>
            <strong>Everyone on {namesSaid([view.name, ...others])}</strong> sees this card. It is
            the default one.
          </span>
          <Button variant="ghost" onClick={() => setOnDefault(null)}>
            Back to {view.name}
          </Button>
        </>
      ) : own ? (
        <>
          <span>
            <strong>Everyone on {view.name}</strong> sees this card. It is {view.name}&apos;s own,
            so a change to the default does not reach it.
          </span>
          <Button variant="ghost" onClick={confirm.ask}>
            Use the default
          </Button>
        </>
      ) : (
        <>
          <span>
            <strong>Everyone on {view.name}</strong> sees this card. It is the default one
            {others.length > 0 ? `, also on ${namesSaid(others)}` : ""}. Your first change gives{" "}
            {view.name} its own.
          </span>
          <Button variant="ghost" onClick={() => setOnDefault(view.id)}>
            Change the default instead
          </Button>
        </>
      )}
    </div>
  );

  return (
    <aside
      className={`${styles.panel} ${styles.cardPanel}`}
      data-testid="card-panel"
      data-drawer-panel
      ref={panelRef}
      tabIndex={-1}
      aria-label="Layout"
    >
      <div className={styles.head}>
        <div className={styles.headRow}>
          <h2 className={styles.optionName}>Layout</h2>
          <span style={{ flex: 1 }} />
          <IconButton size={28} label="Close the layout" title="Close (Esc)" onClick={onClose}>
            ✕
          </IconButton>
        </div>
        <div className={styles.cardPanelSub}>How {view.name} is drawn</div>
      </div>

      <div className={styles.body}>
        {view.kind === "board" && <BoardWidth viewName={view.name} />}
        <section className={styles.cardPanelEditor} aria-label="Card">
          {/* Keyed, so a chip menu open on one card does not stay open on the other. */}
          <CardEditor
            key={project ? "default" : view.id}
            viewId={project ? null : view.id}
            bare
            sample
            drawer={{ note }}
            startOn={!project && view.kind === "list" ? "list" : "card"}
          />
        </section>
      </div>
    </aside>
  );
}

/** Where the default stands on the track, as a share of it. */
const DEFAULT_AT = (BOARD_WIDTH_DEFAULT - BOARD_WIDTH_MIN) / (BOARD_WIDTH_MAX - BOARD_WIDTH_MIN);

/**
 * How wide the columns of this board are, for the person looking. It is
 * theirs, kept in their lens, so the line under it says so. The columns
 * follow the slider at once, and the lens is written only when it is let go:
 * a write a step would be twenty writes a drag. CSS hides it on a phone,
 * where one column is the width of the screen.
 */
function BoardWidth({ viewName }: { viewName: string }) {
  const { boardWidth } = useBoard();
  const { drawBoardWidth, setBoardWidth } = useBoardActions();
  const input = useRef<HTMLInputElement>(null);

  /* React's onChange is the input event, a step at a time. The native change
     is the release, and the one the lens is written on. */
  useEffect(() => {
    const el = input.current;
    if (!el) return;
    const release = () => void setBoardWidth(Number(el.value));
    el.addEventListener("change", release);
    return () => el.removeEventListener("change", release);
  }, [setBoardWidth]);

  const at = (boardWidth - BOARD_WIDTH_MIN) / (BOARD_WIDTH_MAX - BOARD_WIDTH_MIN);
  const off = boardWidth !== BOARD_WIDTH_DEFAULT;

  return (
    <section className={styles.boardSection} aria-label="Board" data-testid="layout-board">
      <h3 className={styles.layoutSectionName}>Board</h3>
      <div className={styles.widthRow}>
        <label className={styles.widthLabel} htmlFor="board-column-width">
          Column width
        </label>
        <div
          className={styles.widthTrack}
          style={{ "--at": at, "--default-at": DEFAULT_AT } as React.CSSProperties}
        >
          {off && <span className={styles.widthNotch} data-testid="width-notch" aria-hidden />}
          <input
            ref={input}
            id="board-column-width"
            className={styles.widthSlider}
            type="range"
            min={BOARD_WIDTH_MIN}
            max={BOARD_WIDTH_MAX}
            step={BOARD_WIDTH_STEP}
            value={boardWidth}
            aria-valuetext={`${boardWidth}px`}
            onChange={(event) => drawBoardWidth(Number(event.currentTarget.value))}
          />
        </div>
        <output className={`${styles.widthValue} mono`} htmlFor="board-column-width">
          {boardWidth}px
        </output>
      </div>
      <div className={styles.cardPanelNote}>
        <span>
          <strong>Only you</strong> see this width, and only on {viewName}.
        </span>
        {off && (
          <Button variant="ghost" onClick={() => void setBoardWidth(BOARD_WIDTH_DEFAULT)}>
            Reset my width
          </Button>
        )}
      </div>
    </section>
  );
}
