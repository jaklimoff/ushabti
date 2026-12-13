"use client";

import { useEffect, useRef, useState } from "react";
import { CardEditor } from "@/components/settings/CardViewPanel";
import { Button, IconButton } from "@/components/ui/Button";
import { ConfirmRow, useConfirm } from "@/components/ui/ConfirmRow";
import { drawsCards } from "@/lib/types";
import { isTyping } from "./keys";
import { useBoard } from "./store";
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
