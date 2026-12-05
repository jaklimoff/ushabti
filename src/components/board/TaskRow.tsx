"use client";

import { MentionText } from "./MentionText";
import { forwardRef, memo, useMemo } from "react";
import { buildRow, partsChip, type TaskName } from "@/lib/card-view";
import { canResize, cellCap, trackFloor, type ListColumn } from "@/lib/list-view";
import { isOpen, lifeOf, runClock, runIsStill, runLine } from "@/lib/run-state";
import type { AgentRunDTO, TaskDTO } from "@/lib/types";
import { Chevron } from "@/components/ui/Marks";
import { useNow } from "@/components/ui/useElapsed";
import { Chip } from "./Chip";
import { useCardLook } from "./store";
import styles from "./board.module.css";

type Props = {
  task: TaskDTO;
  columns: ListColumn[];
  selected?: boolean;
  /** This row carries the list cursor, so it is the list's tab stop. */
  cursor?: boolean;
  ghost?: boolean;
  overlay?: boolean;
  /** This row is one of the picked ones. */
  picked?: boolean;
  /** The task's open run. */
  run?: AgentRunDTO | null;
  onOpen?: () => void;
  /** The parent's key and title, as `TaskCard` takes them. */
  parentKey?: string | null;
  parentTitle?: string | null;
  /** Opens a task by id: the parent the row names. */
  onOpenTask?: (taskId: string) => void;
  /** Picks this row, or puts it back. Absent on the drag overlay. */
  onPick?: (event: React.MouseEvent) => void;
  style?: React.CSSProperties;
  dragProps?: Record<string, unknown>;
  /**
   * Where the row sits in a list of parts under their parents, as
   * `listTree` says: absent when the list is flat. The row only draws it.
   */
  tree?: "leaf" | "folded" | "open" | "part" | "lastPart";
  /** Opens or folds this parent's parts. */
  onToggle?: () => void;
  /** What a drag of this row can and cannot do, said on hover. */
  grip?: string;
};

/**
 * A row draws the card view and decides nothing, exactly as a card does.
 * Which columns there are, in what order and how they read all come from the
 * project's card view; this file only knows how to fill a cell.
 */
export const TaskRow = memo(forwardRef<HTMLDivElement, Props>(TaskRowDrawn));

/* `memo`, reading only `useCardLook()`, for the reason `TaskCard` gives. */
function TaskRowDrawn(
  {
    task,
    columns,
    selected,
    cursor,
    ghost,
    overlay,
    picked: mine = false,
    run = null,
    onOpen,
    parentKey = null,
    parentTitle = null,
    onOpenTask,
    onPick,
    style,
    dragProps,
    tree,
    onToggle,
    grip,
  }: Props,
  ref: React.ForwardedRef<HTMLDivElement>,
) {
  const { items: cardItems, members, former, timeZone, keys, picking, people } = useCardLook();

  /* The row wears the same border a card wears, and the check stays on the
     whole list while anything is picked, so the way out of a pick is where
     the way in was. */

  const parentId = task.parentId;
  const parent = useMemo<TaskName | null>(
    () =>
      parentId && parentKey !== null && parentTitle !== null
        ? { id: parentId, key: parentKey, title: parentTitle }
        : null,
    [parentId, parentKey, parentTitle],
  );

  const slots = useMemo(
    () => buildRow(cardItems, task, members, former, timeZone, keys, parent),
    [cardItems, members, former, timeZone, task, keys, parent],
  );

  const part = tree === "part" || tree === "lastPart";
  const bar = useMemo(
    () => (tree === "folded" || tree === "open" ? partsChip(task) : null),
    [tree, task],
  );

  const className = [
    styles.listRow,
    mine ? styles.listRowPicked : "",
    selected ? styles.listRowSelected : "",
    ghost ? styles.cardGhost : "",
    overlay ? styles.listRowOverlay : "",
  ]
    .filter(Boolean)
    .join(" ");

  // dnd-kit puts its keyboard handler in dragProps. Ours has to run after it,
  // and only when the drag sensor did not already claim the key.
  const dragKeyDown = dragProps?.onKeyDown as
    ((event: React.KeyboardEvent<HTMLDivElement>) => void) | undefined;

  return (
    <div
      ref={ref}
      className={className}
      data-testid={overlay ? "list-row-overlay" : "list-row"}
      style={style}
      data-task-id={task.id}
      data-picked={mine ? "true" : undefined}
      /* A plain click still opens the task. Shift is what says "and this one
         too", so it never opens anything. */
      onClick={(event: React.MouseEvent) => {
        if (event.shiftKey && onPick) return onPick(event);
        onOpen?.();
      }}
      /* A Shift-mousedown means "and the ones in between", never "select the
         words in between", so the browser's own text selection is stopped
         before it starts. Without it a range leaves the table striped blue
         from the heading down. */
      onMouseDown={(event: React.MouseEvent) => {
        if (event.shiftKey) event.preventDefault();
      }}
      data-tree={tree}
      title={grip}
      {...dragProps}
      /* The row holds the check, the fold and the parent's chip, and the
         children of a button are only pictures to a screen reader, so the row
         is a group named for its task. It keeps the drag, the focus and the
         click; the title is the button a reader presses to open it. A part
         under its parent says so in the name, as the indent says it. */
      role="group"
      aria-label={`${task.key} ${task.title}${part ? `, a part of the task above` : ""}`}
      /* dnd-kit hands every row a tab stop. The list keeps one, so Tab reaches
         the cursor in one press and the arrow keys do the walking. */
      tabIndex={cursor && !overlay ? 0 : -1}
      onKeyDown={(event: React.KeyboardEvent<HTMLDivElement>) => {
        dragKeyDown?.(event);
        if (event.key === "Enter" && !event.defaultPrevented && onOpen) {
          event.preventDefault();
          onOpen();
        }
      }}
    >
      {columns.map((column, at) => {
        const held = pinProps(columns, column, at);
        /* The colour the card wears, worn down the side of the line. It lives
           inside the first cell because that cell is the one held in place,
           and a stripe that scrolled away would leave the row unmarked. */
        const edge = at === 0 && slots.edge && (
          <span
            className={styles.listRowEdge}
            data-testid="list-row-edge"
            style={{ background: slots.edge }}
            aria-hidden
          />
        );

        /*
         * The check sits in the gutter the first cell already carries, before
         * the key. Not a column of its own: the columns of a list are the
         * rows of the card view and nothing else, and one that was never on a
         * card has no business being one. It lives inside the first cell
         * because that cell is the one held in place, so a list scrolled
         * sideways keeps its checks beside its keys.
         */
        const check = at === 0 && onPick && !overlay && (
          <button
            className={styles.listPick}
            data-testid="list-pick"
            /* The button is where it is pressed; the box inside it is what is
               drawn. Where there is no hover the button is a 24 px square and
               the box is the same check it always was. */
            data-on={picking ? "true" : undefined}
            aria-pressed={mine}
            aria-label={mine ? `Deselect ${task.key}` : `Select ${task.key}`}
            /* The list has one tab stop, which is the row the cursor is on.
               Forty checks would give it forty-one. `x` is the keyboard way
               in, exactly as it is on the board. */
            tabIndex={-1}
            /* The row is the drag handle and this button sits on top of it. */
            onPointerDown={(event) => event.stopPropagation()}
            /* The press must not move the focus off the cursor row. */
            onMouseDown={(event) => event.preventDefault()}
            onClick={(event) => {
              event.stopPropagation();
              onPick(event);
            }}
          >
            <span className={styles.listPickBox} data-testid="list-pick-box" aria-hidden>
              {mine ? "✓" : ""}
            </span>
          </button>
        );

        if (column.id === "_key") {
          return (
            <span
              key={column.id}
              {...held}
              className={`${styles.listKey} ${part ? styles.listKeyPart : ""} ${held.className}`}
            >
              {edge}
              {check}
              {task.key}
            </span>
          );
        }

        if (column.id === "_title") {
          return (
            <span
              key={column.id}
              style={{ ...held.style, ...capOf(column) }}
              className={`${styles.listTitle} ${held.className}`}
            >
              {edge}
              {check}
              {tree && <TreeLead tree={tree} taskKey={task.key} onToggle={onToggle} />}
              {/* No handler and no tab stop of its own: a press here bubbles
                  to the row, which opens the task. */}
              <span
                className={`${styles.listTitleText} ${part ? styles.listTitlePart : ""}`}
                data-testid="list-row-title"
                title={task.title}
                role={onOpen && !overlay ? "button" : undefined}
              >
                <MentionText text={task.title} people={people} />
              </span>
              {bar && <Chip chip={bar} />}
              {/* A tree has no Parent column, so a part drawn as a top row
                  names its parent here. Under its parent it is handed none. */}
              {tree &&
                slots.cells._parent?.map((chip) => (
                  <Chip key={chip.key} chip={chip} onOpen={overlay ? undefined : onOpenTask} />
                ))}
              {slots.desc && <span className={styles.listDesc}>{slots.desc}</span>}
              {run && <RowRun run={run} />}
            </span>
          );
        }

        return (
          <span
            key={column.id}
            className={`${styles.listChips} ${column.right ? styles.listChipsRight : ""}`}
            style={capOf(column)}
            data-testid="list-cell"
          >
            {slots.cells[column.id]?.map((chip) => (
              <Chip key={chip.key} chip={chip} onOpen={overlay ? undefined : onOpenTask} />
            ))}
          </span>
        );
      })}

      {run && <RunLine run={run} />}
    </div>
  );
}

/**
 * What stands before the title in a list of parts under their parents: the
 * chevron of a parent, the guide line of a part, or the empty place a chevron
 * would take, so every top-level title starts at the same x. The guide hangs
 * off this lead and not off the cell, because the cell is held in place with
 * an inline `left`, and a cell made relative for a line moved by that much.
 */
function TreeLead({
  tree,
  taskKey,
  onToggle,
}: {
  tree: NonNullable<Props["tree"]>;
  taskKey: string;
  onToggle?: () => void;
}) {
  if (tree === "leaf") return <span className={styles.listTreeGap} aria-hidden />;
  if (tree === "part" || tree === "lastPart")
    return (
      <span
        className={styles.listTreeGuide}
        data-last={tree === "lastPart" ? "true" : undefined}
        aria-hidden
      />
    );
  const open = tree === "open";
  return (
    <button
      type="button"
      className={styles.listTreeToggle}
      data-testid="list-tree-toggle"
      aria-expanded={open}
      aria-label={open ? `Fold the parts of ${taskKey}` : `Show the parts of ${taskKey}`}
      /* The row has the one tab stop; Right and Left are the keyboard's way. */
      tabIndex={-1}
      /* The row is a drag handle and a button of its own under this one. */
      onPointerDown={(event) => event.stopPropagation()}
      onMouseDown={(event) => event.preventDefault()}
      onClick={(event) => {
        event.stopPropagation();
        onToggle?.();
      }}
    >
      <Chevron size={10} />
    </button>
  );
}

/**
 * What a held cell needs to stay put: where it stops, and whether it is the
 * last of the held run and so carries the edge. The header draws its cells the
 * same way, which is why this is shared rather than written twice.
 */
export function pinProps(
  columns: ListColumn[],
  column: ListColumn,
  at: number,
): { className: string; style?: React.CSSProperties } {
  const lead = at === 0 ? styles.listCellLead : "";
  if (column.pin === null) return { className: lead };
  const last = columns[at + 1]?.pin === null || at === columns.length - 1;
  return {
    className: [styles.listPin, lead, last ? styles.listPinLast : ""].filter(Boolean).join(" "),
    style: { left: column.pin },
  };
}

/**
 * The ceiling `cellCap` sets, as a style, and the floor a column is drawn
 * with: a column nobody sized is as wide as what it holds, but never narrower
 * than a drop would draw it. The header's cells wear it too.
 */
export function capOf(column: ListColumn): React.CSSProperties | undefined {
  const cap = cellCap(column);
  const floor = canResize(column.item) ? { minWidth: trackFloor(column.id) } : undefined;
  return cap === null ? floor : { ...floor, maxWidth: cap };
}

/**
 * Who is working, and nothing else. A card gives a run its whole footer; a row
 * is one line, and a step that changes every few seconds on forty rows at once
 * is the exact noise the card refused. The whole line the card would have
 * shown is one hover away.
 */
function RowRun({ run }: { run: AgentRunDTO }) {
  const now = useNow(isOpen(run.status));
  const life = lifeOf(run, now);
  const word = runClock(run, now).text;

  return (
    <span
      className={styles.listRunAgent}
      data-testid="list-row-run"
      data-life={life}
      title={`${run.agent.name} · ${runLine(run)} · ${word}`}
    >
      {run.agent.name}
    </span>
  );
}

/**
 * The hairline the row already has, scanning while the run reports. It says
 * alive and says nothing else, which is all the room a line has. A paused or
 * silent run stops it, exactly as it stops the bar on a card.
 */
function RunLine({ run }: { run: AgentRunDTO }) {
  const now = useNow(isOpen(run.status));
  const still = runIsStill(run, now);

  return (
    <span className={styles.listRowRun} aria-hidden>
      <span className={`${styles.listRowRunFill} ${still ? styles.runScanPaused : ""}`} />
    </span>
  );
}
