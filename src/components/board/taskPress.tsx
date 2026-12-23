"use client";

import { useMemo } from "react";
import type { TaskName } from "@/lib/card-view";
import type { AgentRunDTO, TaskDTO } from "@/lib/types";
import styles from "./board.module.css";

/* What a card and a list row share: the parent they name, the press, the key
   and the check in the corner. Each keeps its own look. */

/** What a card and a row are handed alike. */
export type TaskFaceProps = {
  task: TaskDTO;
  selected?: boolean;
  /** This one carries the cursor, so it is the board's or the list's tab stop. */
  cursor?: boolean;
  ghost?: boolean;
  overlay?: boolean;
  /** This one is one of the picked ones. */
  picked?: boolean;
  /** The task's open run. */
  run?: AgentRunDTO | null;
  onOpen?: () => void;
  /**
   * The key and the title of the task this one is a part of, read from the
   * board's tasks. Two strings rather than an object, so they hold still
   * while the parent does and a rename draws only its parts again.
   */
  parentKey?: string | null;
  parentTitle?: string | null;
  /** Opens a task by id: the parent it names. */
  onOpenTask?: (taskId: string) => void;
  /**
   * Picks it, or puts it back: the check, and a Shift-click anywhere on it.
   * The event says which, because a range is only a range when Shift is
   * down. Absent on the drag overlay, which is a picture rather than one.
   */
  onPick?: (event: React.MouseEvent) => void;
  style?: React.CSSProperties;
  dragProps?: Record<string, unknown>;
};

/** The parent as one object that holds still while its key and title do. */
export function useParentName(
  parentId: string | null,
  parentKey: string | null,
  parentTitle: string | null,
): TaskName | null {
  return useMemo(
    () =>
      parentId && parentKey !== null && parentTitle !== null
        ? { id: parentId, key: parentKey, title: parentTitle }
        : null,
    [parentId, parentKey, parentTitle],
  );
}

/**
 * The handlers of a card or a row, with dnd-kit's own in between. A plain
 * click opens the task; Shift is what says "and this one too", so it never
 * opens anything. A Shift-mousedown means "and the ones in between", never
 * "select the words in between", so the browser's own text selection is
 * stopped before it starts. dnd-kit hands every one a tab stop; the board
 * keeps one, the cursor, so Tab reaches it in one press and the arrow keys
 * move it. dnd-kit's keyboard handler is in `dragProps`, and Enter runs after
 * it, only when the drag sensor did not already claim the key.
 */
export function pressProps({
  onOpen,
  onPick,
  dragProps,
  tabStop,
}: {
  onOpen?: () => void;
  onPick?: (event: React.MouseEvent) => void;
  dragProps?: Record<string, unknown>;
  tabStop: boolean;
}) {
  const dragKeyDown = dragProps?.onKeyDown as
    ((event: React.KeyboardEvent<HTMLDivElement>) => void) | undefined;
  return {
    onClick: (event: React.MouseEvent) => {
      if (event.shiftKey && onPick) return onPick(event);
      onOpen?.();
    },
    onMouseDown: (event: React.MouseEvent) => {
      if (event.shiftKey) event.preventDefault();
    },
    ...dragProps,
    /* It holds the check and the parent's chip, and the children of a button
       are only pictures to a screen reader, so it is a group named for its
       task. It keeps the drag, the focus and the click. */
    role: "group",
    tabIndex: tabStop ? 0 : -1,
    onKeyDown: (event: React.KeyboardEvent<HTMLDivElement>) => {
      dragKeyDown?.(event);
      if (event.key === "Enter" && !event.defaultPrevented && onOpen) {
        event.preventDefault();
        onOpen();
      }
    },
  };
}

/**
 * The check that picks a task. The button is where it is pressed; the box
 * inside it is what is drawn, so where there is no hover the button is a
 * 24 px square and the box is the same check it always was. It takes no tab
 * stop, because forty checks would give the board forty-one: `x` is the
 * keyboard way in. It sits on the drag handle, and its press must not move
 * the focus off the cursor.
 */
export function PickCheck({
  kind,
  taskKey,
  picked,
  picking,
  onPick,
}: {
  kind: "card" | "list";
  taskKey: string;
  picked: boolean;
  picking: boolean;
  onPick: (event: React.MouseEvent) => void;
}) {
  return (
    <button
      className={styles[`${kind}Pick`]}
      data-testid={`${kind}-pick`}
      data-on={picking ? "true" : undefined}
      aria-pressed={picked}
      aria-label={picked ? `Deselect ${taskKey}` : `Select ${taskKey}`}
      tabIndex={-1}
      onPointerDown={(event) => event.stopPropagation()}
      onMouseDown={(event) => event.preventDefault()}
      onClick={(event) => {
        event.stopPropagation();
        onPick(event);
      }}
    >
      <span className={styles[`${kind}PickBox`]} data-testid={`${kind}-pick-box`} aria-hidden>
        {picked ? "✓" : ""}
      </span>
    </button>
  );
}
