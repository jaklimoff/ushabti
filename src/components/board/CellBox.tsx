"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { hasOptions, type PropertyDTO, type TaskDTO, type TaskValue } from "@/lib/types";
import { changeAsked, droppedBy } from "@/lib/when";
import { ConfirmRow } from "@/components/ui/ConfirmRow";
import { PropertyControl } from "./controls/PropertyControl";
import { useBoard } from "./store";
import styles from "./CellBox.module.css";

/**
 * How a box went away. `wrote` and `kept` put the focus back on the row:
 * a pick, a Cancel, an Escape, or a second press on the cell. `outside` is a
 * press somewhere else, which keeps the focus where that press put it.
 */
export type CellShut = "wrote" | "kept" | "outside";

/** The room the box keeps from the window's edges. */
const EDGE = 8;
/** How far under, or over, the cell it hangs. */
const GAP = 4;

/**
 * The value of one cell of a list, opened under that cell. It is the panel's
 * own control drawn open with no trigger, so there is one menu and one date
 * box on the board. It writes the one task it was opened on, through the
 * store, and asks first, inside itself, when the value would hide others.
 *
 * It lies over the window rather than inside the list, because the list
 * scrolls and clips, and a box cut by its own table is no use. So it follows
 * its cell on every scroll, and turns up or left where the window ends.
 */
export function CellBox({
  task,
  property,
  anchor,
  onShut,
}: {
  task: TaskDTO;
  property: PropertyDTO;
  /** The cell it hangs under, read afresh: a sorted row may move. */
  anchor: () => HTMLElement | null;
  onShut: (how: CellShut) => void;
}) {
  const { data, setValue, addOption } = useBoard();
  const box = useRef<HTMLDivElement>(null);
  const [asking, setAsking] = useState<{ value: TaskValue; question: string } | null>(null);
  /* What the control said before it said it was done, read in the same
     breath: the state of a question set a moment ago is not drawn yet. */
  const asked = useRef(false);
  const wrote = useRef(false);
  /* A press outside blurs the date box so it saves, and that blur ends the
     box too: it must end it as the press, which keeps the focus it gave. */
  const leaving = useRef(false);
  const shut = useRef(false);

  function end(how: CellShut) {
    if (shut.current) return;
    shut.current = true;
    onShut(leaving.current ? "outside" : how);
  }

  function write(value: TaskValue) {
    wrote.current = true;
    void setValue(task.id, property.id, value);
  }

  function changed(value: TaskValue) {
    const lost = droppedBy(task.values, data.properties, property.id, value);
    if (!lost.length) return write(value);
    asked.current = true;
    setAsking({ value, question: changeAsked(property, value, lost) });
  }

  function done() {
    if (asked.current) return;
    end(wrote.current ? "wrote" : "kept");
  }

  /* The latest `end`, for the listeners below, which are put on once. */
  const latest = useRef(end);
  useLayoutEffect(() => {
    latest.current = end;
  });

  /* A press outside puts it away, and a press on its own cell is the cell's:
     the click that follows shuts it. A removed box raises no blur, so what
     the date box holds is blurred first, and its own blur saves it. */
  useEffect(() => {
    function onDown(event: MouseEvent | TouchEvent) {
      const target = event.target as Node | null;
      if (!target || box.current?.contains(target) || anchor()?.contains(target)) return;
      leaving.current = true;
      const focused = document.activeElement;
      if (focused instanceof HTMLElement && box.current?.contains(focused)) focused.blur();
      latest.current("outside");
    }
    document.addEventListener("mousedown", onDown, true);
    document.addEventListener("touchstart", onDown, true);
    return () => {
      document.removeEventListener("mousedown", onDown, true);
      document.removeEventListener("touchstart", onDown, true);
    };
  }, [anchor]);

  /* Under the cell, on its left edge; over it when the window ends below,
     and further left when it ends on the right. Written straight onto the
     box, because a scroll that drew the board again to move one box would
     be the slowest way to move it. */
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    function place() {
      const cell = anchor();
      if (!cell || !el) return;
      const at = cell.getBoundingClientRect();
      const wide = document.documentElement.clientWidth;
      const tall = window.visualViewport?.height ?? window.innerHeight;
      const { offsetWidth: width, offsetHeight: height } = el;
      let top = at.bottom + GAP;
      if (top + height > tall - EDGE) {
        const above = at.top - GAP - height;
        top = above >= EDGE ? above : Math.max(EDGE, tall - EDGE - height);
      }
      const left = Math.max(EDGE, Math.min(at.left, wide - EDGE - width));
      el.style.top = `${Math.round(top)}px`;
      el.style.left = `${Math.round(left)}px`;
    }
    place();
    const sized = new ResizeObserver(place);
    sized.observe(el);
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    window.visualViewport?.addEventListener("resize", place);
    return () => {
      sized.disconnect();
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
      window.visualViewport?.removeEventListener("resize", place);
    };
  }, [anchor]);

  /* The question takes the focus the menu had, so a keyboard answers it. */
  useEffect(() => {
    if (asking) box.current?.querySelector<HTMLElement>("[data-confirm-yes]")?.focus();
  }, [asking]);

  return createPortal(
    <div
      ref={box}
      data-cell-box
      data-testid="cell-box"
      className={styles.box}
      /* Its keys are its own: no step of the list's cursor, no fold, no `x`
         and no `n` while it is open. A shortcut with a modifier still works. */
      onKeyDown={(event) => {
        if (event.metaKey || event.ctrlKey) return;
        event.stopPropagation();
        if (event.key !== "Escape") return;
        event.preventDefault();
        end("kept");
      }}
    >
      {asking ? (
        <div className={styles.ask} data-testid="value-confirm">
          <ConfirmRow
            question={asking.question}
            confirmLabel="Yes, change"
            onConfirm={() => {
              write(asking.value);
              end("wrote");
            }}
            onCancel={() => end("kept")}
          />
        </div>
      ) : (
        <PropertyControl
          property={property}
          value={task.values[property.id] ?? null}
          members={data.members}
          former={data.former}
          today={data.today}
          taskId={task.id}
          onChange={changed}
          onAddOption={
            hasOptions(property.type) ? (name) => addOption(property.id, name) : undefined
          }
          bare={{ onDone: done }}
        />
      )}
    </div>,
    document.body,
  );
}
