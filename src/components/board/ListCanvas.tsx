"use client";

import { DndContext, DragOverlay } from "@dnd-kit/core";
import { SortableContext, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import Link from "next/link";
import {
  lazy,
  memo,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { cursorTarget, sortByPosition, type BoardColumn, type CursorStep } from "@/lib/board";
import { cellsInPlace } from "@/lib/cell-change";
import { openPartsOf, setFolded, subscribeFolded, writeOpenParts } from "@/lib/fold";
import { listTree, type TreeRow } from "@/lib/list-tree";
import { canResize, listColumns, sortArrow, type ListColumn } from "@/lib/list-view";
import { canSort, pressSort, sortTasks, sortWayInline } from "@/lib/sort";
import type { AgentRunDTO, TaskDTO } from "@/lib/types";
import { useMoveStyle, useSameIds, useStable } from "@/components/ui/useStable";
import type { CellShut } from "./CellBox";
import { ready } from "./ready";
import { loadCellBox, loaded, warmCellBox } from "./warm";
import { useCursorBack, useNewTask, useShortcut } from "./keys";
import { Composer } from "./Column";
import { useBoard } from "./store";
import { TaskRow, capOf, pinProps } from "./TaskRow";
import { STILL, useListHead } from "./useListHead";
import { peersOf, useListDrag } from "./useListDrag";
import styles from "./board.module.css";
import { useAddRow } from "./useAddRow";

/** The keys that move the cursor. Every other key is left alone. */
const STEPS: Record<string, CursorStep | undefined> = {
  ArrowUp: "up",
  ArrowDown: "down",
  Home: "first",
  End: "last",
};

/** The task an event happened on, or null when it happened somewhere else. */
function rowIdOf(target: EventTarget | null): string | null {
  if (!(target instanceof HTMLElement)) return null;
  return target.closest<HTMLElement>("[data-task-id]")?.dataset.taskId ?? null;
}

/*
 * Whether anything has slid under the head or under the held cells, and
 * whether the table goes on past the right edge. Written straight onto the
 * elements, because a scroll event re-rendering forty rows to move one shadow
 * would be the slowest way to draw a hairline.
 */
/*
 * How wide the list's window is, as a variable its kept widths are drawn
 * against. A share of the grid itself was a share of something that changes
 * the moment the share is drawn: a list wider than its window shrank on the
 * drop. The window does not change with what is in it.
 */
function markPanel(el: HTMLElement) {
  el.style.setProperty("--list-panel", `${el.clientWidth}px`);
}

function markScrolled(el: HTMLElement) {
  el.toggleAttribute("data-scrolled", el.scrollTop > 0);
  el.toggleAttribute("data-scrolled-x", el.scrollLeft > 0);
  /* A scrollbar that only shows while it is touched says nothing, so the edge
     of a table that goes on fades instead. It sits on the frame, which does
     not scroll, so the fade stays at the edge of the window. */
  el.parentElement?.toggleAttribute(
    "data-more-x",
    el.scrollLeft + el.clientWidth < el.scrollWidth - 1,
  );
}

/** Which way a heading orders: both ways while it only offers, one once it does. */
const ARROW = {
  none: "M3 4l2-2 2 2M3 6l2 2 2-2",
  up: "M5 8.5V1.5M2.5 4L5 1.5 7.5 4",
  down: "M5 1.5v7M2.5 6L5 8.5 7.5 6",
};

/** The arrow follows the words beside it; see `sortArrow`. */
function SortArrow({ way }: { way: keyof typeof ARROW }) {
  return (
    <svg viewBox="0 0 10 10" width="10" height="10" aria-hidden focusable="false">
      <path
        d={ARROW[way]}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** How far one press of an arrow moves a column's edge, and with Shift. */
const WIDTH_STEP = 16;
const WIDTH_LEAP = 64;

/*
 * Brings a row into view up and down, and never sideways. The key and the
 * title are held in place, so a row is always named wherever the table sits;
 * a sideways jump only hid the first property under the title.
 */
function showRow(root: HTMLElement | null, row: HTMLElement) {
  const left = root?.scrollLeft ?? 0;
  row.scrollIntoView({ block: "nearest" });
  if (root) root.scrollLeft = left;
}

/* The box a cell opens is not in a board's first load: it carries the value
   control. One `lazy` for the life of the page, as a drawer is. */
const LazyCellBox = lazy(() =>
  loaded.cellBox ? ready({ default: loaded.cellBox }) : loadCellBox(),
);

/** The cell whose value box is open. */
type OpenCell = { taskId: string; columnId: string };

function focusRow(root: HTMLElement | null, taskId: string) {
  const row = root?.querySelector<HTMLElement>(`[data-task-id="${taskId}"]`);
  if (!row) return;
  row.focus({ preventScroll: true });
  showRow(root, row);
}

/**
 * The list.
 *
 * A board draws the tasks of one property value in a column; a list draws all
 * of them in the one order every view already shares. That order is a task's
 * `position`, and until now no screen showed it — a board only ever draws a
 * subsequence of it, so nobody could see the order they were all sharing. This
 * is that screen, and its drag is the only place a task can be moved without
 * also changing a property.
 */
export function ListCanvas({
  selectedTaskId,
  onOpenTask,
  litColumnId = null,
}: {
  selectedTaskId: string | null;
  /** Opens a task in the panel: a row, or the parent a row names. */
  onOpenTask: (task: { id: string; key: string } | null) => void;
  /** The column the Columns drawer is changing, whose heading lights up. */
  litColumnId?: string | null;
}) {
  const {
    data,
    view,
    visibleTasks,
    cardItems,
    sort,
    viewSort,
    setSort,
    lensWidths,
    setWidths,
    moveRow,
    moveTask,
    togglePick,
    pickTo,
    unpick,
    runOf,
    nameOf,
    isPicked,
    controlRun,
    notify,
  } = useBoard();
  const { composing, setComposing, addNote, commit } = useAddRow(selectedTaskId, onOpenTask);
  const [cursor, setCursor] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  /* Where the table sat sideways before the last scroll, so a focus that
     scrolled it can be put back. The scroll event comes a frame after the
     focus, so this still holds the old place when the focus arrives. */
  const restingLeft = useRef(0);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [cell, setCell] = useState<OpenCell | null>(null);
  /* The box a handler already put away, so a blur and a press that end it
     in one breath end it once. */
  const shutOne = useRef<OpenCell | null>(null);
  /* The row a pick in a cell's box was on, and where it stood, so the cursor
     can stay with the task, or take the row that took its place. */
  const following = useRef<{ taskId: string; at: number; top: number } | null>(null);

  const nested = view?.kind === "list" && !!view.nested;
  const head = useListHead({
    cardItems,
    lensWidths,
    setWidths,
    moveRow,
    nested,
    mayMove: data.project.mayStructure,
    gridRef,
    scrollRef,
  });
  const { columns, template, rowColumns, movable, resizing } = head;

  /*
   * The rank every view shares, unless somebody asked a heading for another
   * order. A sort writes nothing, so the rank underneath is untouched and the
   * boards go on showing it.
   */
  const base = useMemo(
    () => sortTasks(sortByPosition(visibleTasks), sort, cardItems, data.members, data.former),
    [visibleTasks, sort, cardItems, data.members, data.former],
  );

  /*
   * Parts under their parent. `listTree` decides the rows: the filter picks
   * the top ones, and an open parent shows every part it has. What is open is
   * this person's, in this browser, and everything starts folded.
   */
  const viewId = view?.id ?? "";
  const opened = useSyncExternalStore(subscribeFolded, () => openPartsOf(viewId), noneOpen);
  const tree = useMemo<TreeRow[] | null>(
    () =>
      nested
        ? listTree({
            tasks: data.tasks,
            passing: visibleTasks,
            order: (tasks) =>
              sortTasks(sortByPosition(tasks), sort, cardItems, data.members, data.former),
            open: new Set(opened),
          })
        : null,
    [nested, data.tasks, visibleTasks, sort, cardItems, data.members, data.former, opened],
  );
  const treeOf = useMemo(() => new Map(tree?.map((r) => [r.task.id, r])), [tree]);
  const drag = useListDrag({
    base,
    tree,
    treeOf,
    tasks: data.tasks,
    gridRef,
    runOf,
    controlRun,
    notify,
    moveTask,
  });
  const { activeTaskId, activeTask, preview, shown, liftedParts } = drag;
  const treeTasks = useMemo(() => shown?.map((r) => r.task) ?? null, [shown]);
  const rows = treeTasks ?? preview ?? base;

  // A list has one composer, at the end, so `n` has one place to open it.
  useNewTask(() => {
    if (!activeTaskId) setComposing(true);
  });

  /*
   * A drag writes a rank, and a sorted list is not showing ranks. Dropping a
   * row between two others would write an order nobody on this screen can see
   * and then leave the row where the sort puts it, which reads as the drag
   * having failed. So the rows are held still, and the chip above says why.
   * A tree that is not sorted moves: a top row among the top rows, and a part
   * among the parts of its own parent. No drag changes a parent.
   */
  const sorted = sort !== null;

  /*
   * The cursor walks the same function the board walks, over a list that is one
   * column of rows. Up and down are the only steps that mean anything, and
   * `cursorTarget` already answers null for the other two, because its sideways
   * loop finds no second column. One walker, one set of rules.
   */
  const oneColumn = useMemo<BoardColumn[]>(
    () => [{ id: "list", name: "", color: "", value: null, isNone: false, tasks: rows }],
    [rows],
  );

  /* One row at a time carries the cursor, and that row is the list's only tab
     stop. A cursor whose task left the list falls back to the first row, so the
     list is never a dead end. */
  const cursorTaskId = useMemo(
    () => (cursor && rows.some((t) => t.id === cursor) ? cursor : (rows[0]?.id ?? null)),
    [cursor, rows],
  );

  /* `x` picks the row the cursor is on, and puts it back. It is the whole
     keyboard route into a pick: the checks are not tab stops, because the
     list has one, exactly as the board does. */
  useShortcut("x", () => {
    if (activeTaskId) return;
    if (cursorTaskId) togglePick(cursorTaskId);
  });

  useEffect(() => {
    if (composing) inputRef.current?.focus();
  }, [composing]);

  /*
   * A task the address bar names is one row among hundreds, and unlike a card
   * on a board it is the only place that task appears. Take it to it once.
   */
  const scrolledTo = useRef<string | null>(null);
  useEffect(() => {
    if (!selectedTaskId || scrolledTo.current === selectedTaskId) return;
    scrolledTo.current = selectedTaskId;
    const row = scrollRef.current?.querySelector<HTMLElement>(`[data-task-id="${selectedTaskId}"]`);
    if (row) showRow(scrollRef.current, row);
  }, [selectedTaskId]);

  /* The edges are read again whenever the table or its window changes size,
     not only on a scroll: a list that opens wider than its window has to say
     so before anybody touches it. */
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    markScrolled(el);
    markPanel(el);
    const observer = new ResizeObserver(() => {
      markScrolled(el);
      markPanel(el);
    });
    observer.observe(el);
    if (el.firstElementChild) observer.observe(el.firstElementChild);
    return () => observer.disconnect();
  }, []);

  /*
   * Picking one row, and picking a run of them.
   *
   * A list is one column of rows, so the run is the whole list: the rows
   * between two of them on screen are the rows between them in the one order
   * the list is drawing. That is the difference from a board, where a run
   * across two columns is two runs. Shift is the only thing that means "and
   * the ones in between", so a plain press is always one row.
   */
  /* One function for the life of the list, so a row that did not change
     does not draw again for a new handler. */
  const rowIds = useSameIds(rows);
  const pickRow = useStable((taskId: string, event: React.MouseEvent) => {
    if (event.shiftKey)
      pickTo(
        taskId,
        rows.map((t) => t.id),
        selectedTaskId,
      );
    else togglePick(taskId);
  });
  const openRow = useStable((taskId: string) => {
    const task = rows.find((t) => t.id === taskId);
    if (task) onOpenTask(task);
  });
  const toggleParts = useStable((taskId: string) => {
    const folding = opened.includes(taskId);
    /* What folds away is no longer on screen, so it is no longer picked: a
       pick nobody can see would still be written by the bar. */
    if (folding) unpick(data.tasks.filter((t) => t.parentId === taskId).map((t) => t.id));
    writeOpenParts(viewId, setFolded(opened, taskId, !folding));
  });
  const openAny = useStable((taskId: string) => {
    const task = nameOf(taskId);
    if (task) onOpenTask(task);
  });

  /*
   * A value changed in its own cell. The row only says which cell was
   * pressed; the list draws the one box, and puts it away. A press on the
   * cell whose box is open shuts it, and a press on another cell opens that
   * one, because the box's own press outside has already put this one away.
   */
  const shutCell = useStable((how: CellShut) => {
    const open = cell;
    if (!open || shutOne.current === open) return;
    shutOne.current = open;
    setCell(null);
    if (how === "outside") return;
    if (how === "wrote")
      following.current = {
        taskId: open.taskId,
        at: rows.findIndex((t) => t.id === open.taskId),
        top: scrollRef.current?.scrollTop ?? 0,
      };
    /* The list does not scroll after a sorted row: the person keeps their place. */
    scrollRef.current
      ?.querySelector<HTMLElement>(`[data-task-id="${open.taskId}"]`)
      ?.focus({ preventScroll: true });
  });
  const pressCell = useStable((taskId: string, columnId: string) => {
    if (cell?.taskId === taskId && cell.columnId === columnId && shutOne.current !== cell) {
      /* A removed box raises no blur, so a typed day is blurred first, and
         its own blur saves it. */
      const focused = document.activeElement;
      if (focused instanceof HTMLElement && focused.closest("[data-cell-box]")) focused.blur();
      shutCell("kept");
      return;
    }
    setCursor(taskId);
    setCell({ taskId, columnId });
  });
  const anchorOf = useCallback(
    () =>
      cell
        ? (scrollRef.current?.querySelector<HTMLElement>(
            `[data-task-id="${cell.taskId}"] [data-cell="${cell.columnId}"]`,
          ) ?? null)
        : null,
    [cell],
  );

  /* The task and the property a box is open on, read afresh. Somebody else
     may take the task off the list or delete the property, and a row that
     is lifted is not where its box hangs: the box goes, and writes nothing. */
  const cellTask = cell ? rows.find((t) => t.id === cell.taskId) : undefined;
  const cellProperty = cell ? data.properties.find((p) => p.id === cell.columnId) : undefined;
  const cellLive =
    !!cellTask &&
    !!cellProperty &&
    !activeTaskId &&
    rowColumns.some((c) => c.id === cell?.columnId) &&
    cellsInPlace(rowColumns, cellTask, data.properties).split(" ").includes(cellProperty.id);
  if (cell && !cellLive) setCell(null);

  /* After a pick the cursor stays with the task, wherever a sort put it. When
     the filter took it away, the row that took its place has the cursor, or
     the last one, or the way to add a task when no row is left. */
  useLayoutEffect(() => {
    const follow = following.current;
    if (!follow) return;
    following.current = null;
    if (rows.some((t) => t.id === follow.taskId)) {
      /* The browser keeps a moved, focused row in view on its own, which
         took a sorted list along to the row's new place. The person keeps
         theirs: the list is put back, now and once the frame is drawn. */
      const root = scrollRef.current;
      if (!root) return;
      root.scrollTop = follow.top;
      requestAnimationFrame(() => {
        root.scrollTop = follow.top;
      });
      return;
    }
    const next = rows[Math.min(follow.at, rows.length - 1)];
    if (!next) {
      scrollRef.current?.querySelector<HTMLElement>('[data-testid="list-add"]')?.focus();
      return;
    }
    setCursor(next.id);
    scrollRef.current
      ?.querySelector<HTMLElement>(`[data-task-id="${next.id}"]`)
      ?.focus({ preventScroll: true });
  }, [rows]);

  useCursorBack(selectedTaskId, (taskId) => {
    const back = rows.some((t) => t.id === taskId) ? taskId : cursorTaskId;
    if (!back) return;
    setCursor(back);
    focusRow(scrollRef.current, back);
  });

  /* Focus and the cursor are the same thing, so a click or a Tab onto a row
     moves the cursor with it. The browser scrolls a focused row into view
     sideways too, and the first Tab slid Priority under the title; the held
     key and title already name the row, so the table is put back where it
     was. */
  function onRowFocus(event: React.FocusEvent<HTMLDivElement>) {
    const id = rowIdOf(event.target);
    if (!id) return;
    setCursor(id);
    const el = event.currentTarget;
    if (el.scrollLeft !== restingLeft.current) el.scrollLeft = restingLeft.current;
  }

  function onRowKeys(event: React.KeyboardEvent<HTMLDivElement>) {
    // While a row is lifted the arrows belong to the drag sensor.
    if (activeTaskId) return;

    /* Space lifts a row, and a sorted list has no rank to lift one to. The
       sensor is off, so without this the press would fall through and scroll
       the list instead — which reads as the list having jumped by itself. */
    if (sorted && event.key === " " && rowIdOf(event.target)) {
      event.preventDefault();
      return;
    }

    if (tree && (event.key === "ArrowRight" || event.key === "ArrowLeft")) {
      walkTree(event);
      return;
    }

    const step = STEPS[event.key];
    if (!step) return;
    // Keys typed in the composer are not ours. Left and right are nobody's:
    // a list has no sideways, and swallowing them would stop a wide one
    // scrolling.
    const from = rowIdOf(event.target);
    if (!from) return;

    event.preventDefault();
    const next = cursorTarget(oneColumn, from, step);
    if (!next || next === from) return;
    setCursor(next);
    focusRow(scrollRef.current, next);
  }

  /*
   * Right on a folded parent opens it, and on an open one steps to its first
   * part. Left on an open parent folds it, and on a part steps to its parent.
   * Anywhere else the keys are nobody's, so a wide list still scrolls.
   */
  function walkTree(event: React.KeyboardEvent<HTMLDivElement>) {
    const from = rowIdOf(event.target);
    const row = from ? treeOf.get(from) : undefined;
    if (!row) return;
    const right = event.key === "ArrowRight";
    let next: string | null = null;
    if (row.parent && right && !row.open) toggleParts(row.task.id);
    else if (row.parent && right) next = rows[rows.indexOf(row.task) + 1]?.id ?? null;
    else if (row.parent && !right && row.open) toggleParts(row.task.id);
    else if (row.depth === 1 && !right) next = row.task.parentId;
    else return;
    event.preventDefault();
    if (!next) return;
    setCursor(next);
    focusRow(scrollRef.current, next);
  }

  return (
    <DndContext
      id="ushabti-list"
      sensors={drag.rowDnd.sensors}
      // One vertical list of rows, all the same height. There is no tall empty
      // container here to lose a sum of corner distances to, which is the whole
      // reason the board cannot use this. A tree only limits which rows it
      // may pick among.
      collisionDetection={drag.rowDnd.collisionDetection}
      onDragStart={drag.rowDnd.onDragStart}
      onDragEnd={drag.rowDnd.onDragEnd}
      onDragCancel={drag.rowDnd.onDragCancel}
      autoScroll={{ threshold: { x: 0.1, y: 0.2 }, acceleration: 14 }}
    >
      <div className={styles.list} data-testid="list-view">
        <div
          className={styles.listScroll}
          ref={scrollRef}
          onFocus={onRowFocus}
          onKeyDown={onRowKeys}
          onPointerEnter={warmCellBox}
          onScroll={(event) => {
            restingLeft.current = event.currentTarget.scrollLeft;
            markScrolled(event.currentTarget);
          }}
          style={{ "--list-cols": template } as React.CSSProperties}
        >
          <div className={styles.listGrid} ref={gridRef}>
            {/* A heading that can order the list is a button. The order is
                mine and writes no rank, so the rank everybody shares is still
                the one the boards draw; see `pressSort`. A list has no Sort
                button, so the heading also has to say it can be pressed. */}
            <DndContext id="ushabti-list-head" {...head.headDnd}>
              <SortableContext items={movable} strategy={STILL}>
                <div
                  className={styles.listHead}
                  data-testid="list-head"
                  style={{ "--list-line": `${head.lineHeight}px` } as React.CSSProperties}
                >
                  {columns.map((column, at) => {
                    const held = pinProps(columns, column, at);
                    const on = sort?.columnId === column.id ? sort.direction : null;
                    /* The press writes my order, and mine falls back to the view's.
                       So the heading says what the screen will show after it, which
                       is not always the board's own order. */
                    const next = pressSort(sort, viewSort, column.id);
                    const after = next ?? viewSort;
                    /* The words come from the one table the Sort button and the
                       chip read, so a heading never names an order another way. */
                    const again =
                      after?.columnId === column.id
                        ? `Again for ${sortWayInline(column.item, after.direction)}.`
                        : after
                          ? "Again for this view's own order."
                          : "Again for the board's own order.";
                    const said = on
                      ? `${column.name}, ${sortWayInline(column.item, on)}. ${again}`
                      : `Order by ${column.name}`;
                    const className = [
                      styles.listHeadCell,
                      column.right ? styles.listHeadRight : "",
                      on ? styles.listHeadOn : "",
                    ]
                      .filter(Boolean)
                      .join(" ");

                    const slot = {
                      column,
                      lit: litColumnId === column.id,
                      className: held.className,
                      style: { ...held.style, ...capOf(column) },
                      resizing: resizing === column.id,
                      onGrab: (x: number) => head.startResize(column.id, x),
                      onStep: (by: number) => head.stepWidth(column.id, by),
                      onReset: () => head.resetWidth(column.id),
                      share: lensWidths[column.id] ?? null,
                    };

                    if (!canSort(column.item)) {
                      return (
                        <HeadSlot key={column.id} {...slot}>
                          {() => <span className={className}>{column.name}</span>}
                        </HeadSlot>
                      );
                    }

                    const Slot = movable.includes(column.id) ? MovableHeadSlot : HeadSlot;
                    return (
                      <Slot key={column.id} {...slot} marker={head.markerOf(column.id)}>
                        {(grab) => (
                          <button
                            type="button"
                            {...grab}
                            className={className}
                            data-testid="list-head-cell"
                            /* `aria-sort` belongs to a columnheader, and nothing here
                               is one: the list is a grid that reads like a table, and
                               its rows are buttons. So the state goes in the name,
                               where it is read either way. */
                            aria-label={said}
                            /* Down, then up, then the third press takes my order
                               away, which is why it is on the heading and not hidden
                               in a menu. The list can be dragged again only when the
                               view has no order of its own; if it has one, the list
                               falls back to it and stays held. */
                            title={said}
                            onClick={() => void setSort(next)}
                          >
                            <span className={styles.listHeadWords} data-testid="list-head-name">
                              {column.name}
                            </span>
                            <span
                              className={`${styles.listHeadArrow} ${on ? "" : styles.listHeadHint}`}
                              aria-hidden
                            >
                              <SortArrow way={on ? sortArrow(column.item, on) : "none"} />
                            </span>
                          </button>
                        )}
                      </Slot>
                    );
                  })}
                </div>
              </SortableContext>
              <DragOverlay dropAnimation={null} zIndex={300}>
                {head.carriedColumn && (
                  <div className={`${styles.listHeadCell} ${styles.listHeadLifted}`}>
                    <span className={styles.listHeadWords}>{head.carriedColumn.name}</span>
                  </div>
                )}
              </DragOverlay>
            </DndContext>

            <SortableContext items={rowIds} strategy={drag.rowStrategy}>
              {rows.map((task) => (
                <SortableRow
                  key={task.id}
                  task={task}
                  columns={rowColumns}
                  selected={selectedTaskId === task.id}
                  cursor={cursorTaskId === task.id}
                  frozen={sorted}
                  tree={treeWord(treeOf.get(task.id))}
                  peers={peersOf(treeOf.get(task.id))}
                  onToggle={toggleParts}
                  picked={isPicked(task.id)}
                  run={runOf(task.id)}
                  /* A part drawn under its parent does not name it again. */
                  parentKey={
                    task.parentId && !underParent(treeOf.get(task.id))
                      ? (nameOf(task.parentId)?.key ?? null)
                      : null
                  }
                  parentTitle={
                    task.parentId && !underParent(treeOf.get(task.id))
                      ? (nameOf(task.parentId)?.title ?? null)
                      : null
                  }
                  onOpen={openRow}
                  onOpenTask={openAny}
                  onPick={pickRow}
                  inPlace={cellsInPlace(rowColumns, task, data.properties)}
                  opened={cell?.taskId === task.id ? cell.columnId : null}
                  onCell={pressCell}
                />
              ))}
            </SortableContext>

            {/* One composer, at the end. A column's top and bottom are two
                places; a list has one order and the drag is right there. */}
            {composing ? (
              <div className={styles.listCompose}>
                <div className={styles.listComposeSlot}>
                  <Composer
                    ref={inputRef}
                    note={addNote}
                    commit={(title) => void commit(title, base.at(-1)?.id ?? null)}
                    cancel={() => setComposing(false)}
                  />
                </div>
              </div>
            ) : (
              <button
                className={styles.listAdd}
                data-testid="list-add"
                aria-label="Add a task"
                onClick={() => setComposing(true)}
              >
                <span className={styles.listAddWords}>
                  <span className={styles.listAddPlus} aria-hidden>
                    +
                  </span>
                  Add a task
                </span>
              </button>
            )}

            {/* The first list a person sees is a row of headings over nothing.
                The words that explain it sit under the way in, where the eye
                already is, and not at the foot of the window. */}
            {data.tasks.length === 0 && (
              <p className={styles.listFirst} data-testid="list-first">
                The columns of a list are what a card carries, which you arrange on the{" "}
                <Link href={`/p/${data.project.id}/settings/card`}>Card</Link> page. Every field on
                a task is a property of yours — Status, Priority, Assignee and the rest — so you can
                rename or delete any of them.
              </p>
            )}
          </div>
        </div>
      </div>

      {cell && cellLive && cellTask && cellProperty && (
        <Suspense fallback={null}>
          <LazyCellBox
            key={`${cell.taskId} ${cell.columnId}`}
            task={cellTask}
            property={cellProperty}
            anchor={anchorOf}
            onShut={shutCell}
          />
        </Suspense>
      )}

      <DragOverlay dropAnimation={drag.dropAnimation} zIndex={300}>
        {activeTask && (
          <div style={{ ["--list-cols" as string]: drag.liftedCols ?? template }}>
            <TaskRow
              task={activeTask}
              parentKey={
                activeTask.parentId && !underParent(treeOf.get(activeTask.id))
                  ? (nameOf(activeTask.parentId)?.key ?? null)
                  : null
              }
              parentTitle={
                activeTask.parentId && !underParent(treeOf.get(activeTask.id))
                  ? (nameOf(activeTask.parentId)?.title ?? null)
                  : null
              }
              columns={columns}
              run={runOf(activeTask.id)}
              picked={isPicked(activeTask.id)}
              tree={treeWord(treeOf.get(activeTask.id))}
              overlay
            />
            {liftedParts.map((row) => (
              <TaskRow
                key={row.task.id}
                task={row.task}
                parentKey={null}
                parentTitle={null}
                columns={columns}
                run={runOf(row.task.id)}
                picked={isPicked(row.task.id)}
                tree={treeWord(row)}
                overlay
              />
            ))}
          </div>
        )}
      </DragOverlay>
    </DndContext>
  );
}

const NONE_OPEN: string[] = [];
const noneOpen = () => NONE_OPEN;

/** What a row draws of its place in the tree, as one word that holds still. */
function treeWord(row: TreeRow | undefined): React.ComponentProps<typeof TaskRow>["tree"] {
  if (!row) return undefined;
  if (row.depth === 1) return row.last ? "lastPart" : "part";
  if (!row.parent) return "leaf";
  return row.open ? "open" : "folded";
}

const underParent = (row: TreeRow | undefined) => row?.depth === 1;

/* A row holds buttons of its own, so it is a group and not one button. */
const HOLDER = { role: "group" };
const ROW_MOVE = { duration: 220, easing: "cubic-bezier(0.2, 0, 0, 1)" };

/* Every prop holds still while its task does, for the reason `SortableTask`
   in Column.tsx gives. */
const SortableRow = memo(function SortableRow({
  task,
  columns,
  selected,
  cursor,
  frozen,
  tree,
  peers,
  onToggle,
  picked,
  run,
  parentKey,
  parentTitle,
  onOpen,
  onOpenTask,
  onPick,
  inPlace,
  opened,
  onCell,
}: {
  task: TaskDTO;
  columns: ReturnType<typeof listColumns>;
  selected: boolean;
  cursor: boolean;
  /** A sorted list is not showing ranks, so there is no rank to drag one to. */
  frozen: boolean;
  tree: React.ComponentProps<typeof TaskRow>["tree"];
  /** The rows this one may land among, as `peersOf` names them. */
  peers: string;
  onToggle: (taskId: string) => void;
  picked: boolean;
  run: AgentRunDTO | null;
  parentKey: string | null;
  parentTitle: string | null;
  onOpen: (taskId: string) => void;
  onOpenTask: (taskId: string) => void;
  onPick: (taskId: string, event: React.MouseEvent) => void;
  /** The cells that change their value in place, as `cellsInPlace` says. */
  inPlace: string;
  /** The cell whose box is open on this row. */
  opened: string | null;
  onCell: (taskId: string, columnId: string) => void;
}) {
  const rowData = useMemo(() => ({ type: "row", peers }), [peers]);
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: task.id,
    data: rowData,
    disabled: frozen,
    transition: ROW_MOVE,
    attributes: HOLDER,
  });
  const moved = CSS.Translate.toString(transform);
  const style = useMoveStyle(moved, transition);
  /* A held row still opens its task, so it is not disabled. dnd-kit says it
     is, and a reader then reads the chevron and the check inside it as
     disabled too. */
  const dragProps = useMemo(() => {
    const { "aria-disabled": _held, ...rest } = attributes;
    return { ...(frozen ? rest : attributes), ...listeners };
  }, [attributes, listeners, frozen]);
  const id = task.id;
  const open = useCallback(() => onOpen(id), [onOpen, id]);
  const pick = useCallback((event: React.MouseEvent) => onPick(id, event), [onPick, id]);
  const toggle = useCallback(() => onToggle(id), [onToggle, id]);
  const cell = useCallback((columnId: string) => onCell(id, columnId), [onCell, id]);

  return (
    <TaskRow
      ref={setNodeRef}
      task={task}
      columns={columns}
      selected={selected}
      cursor={cursor}
      ghost={isDragging}
      picked={picked}
      run={run}
      parentKey={parentKey}
      parentTitle={parentTitle}
      onOpen={open}
      onOpenTask={onOpenTask}
      onPick={pick}
      style={style}
      dragProps={dragProps}
      tree={tree}
      onToggle={toggle}
      inPlace={inPlace}
      opened={opened}
      onCell={cell}
      grip={
        !frozen && (tree === "part" || tree === "lastPart")
          ? "Drags among the parts of its parent. Part of… in the task menu moves it to another parent."
          : undefined
      }
    />
  );
});

type Grab = ReturnType<typeof useSortable>["listeners"];

type HeadSlotProps = {
  column: ListColumn;
  /** The Columns drawer is changing this column. */
  lit?: boolean;
  className: string;
  style: React.CSSProperties;
  /** Whether this column's edge is in hand. */
  resizing: boolean;
  /** The edge was taken at `x`. */
  onGrab: (x: number) => void;
  /** An arrow key moved the edge by `by` pixels. */
  onStep: (by: number) => void;
  /** The share of the list the person keeps for this column, if any. */
  share: number | null;
  /** Gives the column back the width its content gives it. */
  onReset: () => void;
  /** The heading itself, handed what picks it up when it can be moved. */
  children: (grab: Grab) => React.ReactNode;
  /** Which side of this heading a carried one would land on. */
  marker?: "before" | "after";
};

/**
 * One heading's place in the head: the heading, and the edge that drags the
 * column wider. The edge sits beside the button and not inside it, so a drag
 * of the edge is never a press of the heading.
 */
function HeadSlot({
  column,
  lit,
  className,
  style,
  resizing,
  onGrab,
  onStep,
  onReset,
  share,
  children,
  marker,
  sortable,
}: HeadSlotProps & {
  sortable?: {
    ref: (node: HTMLElement | null) => void;
    grab: Grab;
    moving: boolean;
  };
}) {
  return (
    <div
      ref={sortable?.ref}
      className={`${styles.listHeadSlot} ${className}`}
      style={style}
      data-moving={sortable?.moving ? "true" : undefined}
      data-lit={lit ? "true" : undefined}
      data-marker={marker}
      data-column-id={column.id}
      data-testid="list-head-slot"
    >
      {children(sortable?.grab)}
      {canResize(column.item) && (
        <ColumnEdge
          column={column}
          resizing={resizing}
          onGrab={onGrab}
          onStep={onStep}
          onReset={onReset}
          share={share}
        />
      )}
    </div>
  );
}

/* The heading stays where it is while it is carried: what moves is the
   overlay, and the bar beside the heading it would land by. */
function MovableHeadSlot(props: HeadSlotProps) {
  const { setNodeRef, listeners, isDragging } = useSortable({
    id: props.column.id,
    data: { type: "column" },
  });
  return (
    <HeadSlot {...props} sortable={{ ref: setNodeRef, grab: listeners, moving: isDragging }} />
  );
}

/**
 * The right edge of a heading. Dragged, it sets the column's width and the
 * columns to its right give way; pressed twice, it gives the column back the
 * width its content gives it. The arrow keys move it too, a step at a time,
 * and Delete gives the width back, so the keyboard can do what the mouse does.
 * The list does the arithmetic; the edge only says what the hand did.
 */
function ColumnEdge({
  column,
  resizing,
  onGrab,
  onStep,
  onReset,
  share,
}: {
  column: ListColumn;
  resizing: boolean;
  onGrab: (x: number) => void;
  onStep: (by: number) => void;
  onReset: () => void;
  share: number | null;
}) {
  /* A screen reader hears the width as the share of the list the column
     takes. A column nobody sized has no kept share, so it is measured. */
  const ref = useRef<HTMLSpanElement>(null);
  const [seen, setSeen] = useState<number | null>(null);
  useEffect(() => {
    const slot = ref.current?.parentElement;
    if (!slot || share !== null) return;
    const measure = () => {
      const panel = parseFloat(getComputedStyle(slot).getPropertyValue("--list-panel"));
      setSeen(panel > 0 ? slot.getBoundingClientRect().width / panel : null);
    };
    const watch = new ResizeObserver(measure);
    watch.observe(slot);
    return () => watch.disconnect();
  }, [share]);
  const percent = Math.min(100, Math.max(0, Math.round((share ?? seen ?? 0) * 100)));

  function onPointerDown(event: React.PointerEvent<HTMLSpanElement>) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    onGrab(event.clientX);
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLSpanElement>) {
    const step = event.shiftKey ? WIDTH_LEAP : WIDTH_STEP;
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      onStep(event.key === "ArrowRight" ? step : -step);
    } else if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      onReset();
    }
  }

  return (
    <span
      className={styles.listHeadEdge}
      role="separator"
      aria-orientation="vertical"
      aria-label={`Width of ${column.name}`}
      aria-valuenow={percent}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuetext={`${percent}% of the list`}
      tabIndex={0}
      ref={ref}
      title="Drag to resize. Double-click to fit."
      data-testid="list-head-edge"
      data-active={resizing ? "true" : undefined}
      data-sized={column.track !== null ? "true" : undefined}
      onPointerDown={onPointerDown}
      onDoubleClick={onReset}
      onKeyDown={onKeyDown}
    />
  );
}
