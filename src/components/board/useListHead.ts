"use client";

import {
  MouseSensor,
  closestCenter,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
  type Modifier,
} from "@dnd-kit/core";
import type { SortingStrategy } from "@dnd-kit/sortable";
import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { REST, dragColumns, type DragColumn } from "@/lib/column-fit";
import {
  canResize,
  dragMin,
  listColumns,
  listTemplate,
  sameForRows,
  shareOf,
} from "@/lib/list-view";
import { isMovingBuiltin } from "@/lib/row-order";
import type { useBoard } from "./store";

type Board = ReturnType<typeof useBoard>;

/* A heading moves along the head and nowhere else. */
const alongTheHead: Modifier = ({ transform }) => ({ ...transform, y: 0 });

/*
 * Nothing in the head slides while a heading is carried. The columns under
 * the headings do not move until it is let go, so a heading that stepped
 * aside would sit over another column's values. A bar says where it lands.
 */
export const STILL: SortingStrategy = () => null;

/*
 * The heading under the mouse, or the nearest one to its side. The lifted
 * copy is as wide as its column, so its centre can sit a whole column away
 * from where the person is pointing.
 */
const underThePointer: CollisionDetection = (args) => {
  const x = args.pointerCoordinates?.x;
  if (x === undefined) return closestCenter(args);
  let best: { container: (typeof args.droppableContainers)[number]; away: number } | null = null;
  for (const container of args.droppableContainers) {
    const rect = args.droppableRects.get(container.id);
    if (!rect) continue;
    const away = x < rect.left ? rect.left - x : x > rect.right ? x - rect.right : 0;
    if (!best || away < best.away) best = { container, away };
  }
  return best
    ? [{ id: best.container.id, data: { droppableContainer: best.container, value: best.away } }]
    : [];
};

/**
 * The list's head: its columns, the drag of a heading and the drag of a
 * column's edge.
 */
export function useListHead({
  cardItems,
  lensWidths,
  setWidths,
  moveRow,
  nested,
  mayMove,
  gridRef,
  scrollRef,
}: {
  cardItems: Board["cardItems"];
  lensWidths: Board["lensWidths"];
  setWidths: Board["setWidths"];
  moveRow: Board["moveRow"];
  nested: boolean;
  mayMove: boolean;
  gridRef: RefObject<HTMLDivElement | null>;
  scrollRef: RefObject<HTMLDivElement | null>;
}) {
  /* Every column's width in pixels while an edge is held, drawn as it moves
     and written once when it is let go. A write on every pixel would be a
     request on every pixel. */
  const [live, setLive] = useState<Record<string, number> | null>(null);
  const columns = useMemo(
    () => listColumns(cardItems, lensWidths, live, { nested }),
    [cardItems, lensWidths, live, nested],
  );
  const template = useMemo(() => listTemplate(columns), [columns]);
  /* The columns the rows are handed, kept while a held edge moves only a
     width: the width is in the template, and a row that drew again on every
     pixel of a drag drew every row of the list again. */
  const shownColumns = useRef(columns);
  const rowColumns = useMemo(() => {
    if (!sameForRows(shownColumns.current, columns)) shownColumns.current = columns;
    return shownColumns.current;
  }, [columns]);

  /*
   * A heading moves its column in the one order Settings drags: a list holds
   * no order of its own, so a column moved here moves on every card too, and
   * a property's in the panel. It is dropped by naming what it landed on,
   * exactly as Settings does. The parts a task has of its own move the same
   * way; only the key and the title stay where `listColumns` puts them,
   * because they open every row.
   *
   * A mouse only. A finger on a heading is somebody scrolling a wide list
   * sideways, and a phone moves a property in Settings.
   */
  const movable = useMemo(
    () =>
      mayMove
        ? columns
            .filter((c) => c.item.property || (isMovingBuiltin(c.id) && c.id !== "_key"))
            .map((c) => c.id)
        : [],
    [columns, mayMove],
  );
  const headSensors = useSensors(useSensor(MouseSensor, { activationConstraint: { distance: 5 } }));
  const [carried, setCarried] = useState<{ id: string; over: string | null } | null>(null);
  /* How far down the bar reaches: through every row, so it reads as the line
     the column will stand on and not as a mark on one heading. */
  const [lineHeight, setLineHeight] = useState(0);
  const carriedColumn = carried ? columns.find((c) => c.id === carried.id) : undefined;

  /* Which side of a heading the carried one lands on: past it, in the way it
     is going, as `landedAfter` puts it. */
  function markerOf(id: string): "before" | "after" | undefined {
    if (!carried || carried.over !== id || carried.id === id) return undefined;
    return movable.indexOf(carried.id) < movable.indexOf(id) ? "after" : "before";
  }

  function onHeadDragStart({ active }: DragStartEvent) {
    setLineHeight(gridRef.current?.offsetHeight ?? 0);
    setCarried({ id: String(active.id), over: null });
  }

  function onHeadDragOver({ active, over }: DragOverEvent) {
    setCarried({ id: String(active.id), over: over ? String(over.id) : null });
  }

  function onHeadDragEnd({ active, over }: DragEndEvent) {
    setCarried(null);
    if (!over || active.id === over.id) return;
    void moveRow(String(active.id), String(over.id));
  }

  /*
   * Dragging a column's edge. The row is measured once, when the edge is
   * taken, and every step works from that: the dragged column goes where the
   * pointer is, and `dragColumns` says what the others give. The room is the
   * row as it stood, the empty space at the end included, so a drag never
   * pushes the table past the window.
   */
  const resize = useRef<{
    id: string;
    x: number;
    row: DragColumn[];
    total: number;
    at: Record<string, number> | null;
    stop: () => void;
  } | null>(null);
  const [resizing, setResizing] = useState<string | null>(null);

  /** The row as it is drawn: every column a drag can touch, and the room at the end. */
  function measureRow(): { row: DragColumn[]; total: number; panel: number } | null {
    const grid = gridRef.current;
    if (!grid) return null;
    const slots = [...grid.querySelectorAll<HTMLElement>("[data-column-id]")];
    const row: DragColumn[] = [];
    let last = 0;
    for (const slot of slots) {
      const column = columns.find((c) => c.id === slot.dataset.columnId);
      if (!column || !canResize(column.item)) continue;
      const rect = slot.getBoundingClientRect();
      const width = Math.round(rect.width);
      /* A column already narrower than the drag's floor is not pushed out to
         it by a drag somewhere else. */
      row.push({
        id: column.id,
        width,
        min: dragMin(column.id, width),
        resizable: true,
      });
      last = rect.right;
    }
    const rest = Math.max(0, Math.round(grid.getBoundingClientRect().right - last - 8));
    row.push({ id: REST, width: rest, min: 0, resizable: true });
    const panel = scrollRef.current?.clientWidth ?? 0;
    return { row, total: row.reduce((sum, c) => sum + c.width, 0), panel };
  }

  /** The widths a step leaves: the dragged column set to `width`, the rest giving way. */
  function stepRow(row: DragColumn[], id: string, width: number, total: number) {
    const dragged = row.find((c) => c.id === id);
    if (!dragged) return null;
    const moved = row.map((c) => (c.id === id ? { ...c, width: Math.max(width, c.min) } : c));
    const changes = dragColumns(moved, id, total);
    const out: Record<string, number> = {};
    for (const c of moved) if (c.id !== REST) out[c.id] = changes.get(c.id) ?? c.width;
    return out;
  }

  /* Every resizable column is kept as its share of the list, not only the one
     dragged: its neighbours gave it their room, and they keep what they have. */
  function writeShares(widths: Record<string, number>, panel: number) {
    if (!panel) return;
    const next = { ...lensWidths };
    for (const [id, width] of Object.entries(widths)) next[id] = shareOf(width, panel);
    void setWidths(next);
  }

  function endResize(keep: boolean) {
    const r = resize.current;
    if (!r) return;
    resize.current = null;
    r.stop();
    setResizing(null);
    setLive(null);
    if (keep && r.at) writeShares(r.at, scrollRef.current?.clientWidth ?? 0);
  }

  function startResize(id: string, x: number) {
    endResize(false);
    const measured = measureRow();
    if (!measured) return;

    /* The page listens, not the edge: an edge that missed the pointer going up
       kept on resizing under a plain hover. A move with no button down ends
       the drag too, for a release the page never heard. */
    const onMove = (event: PointerEvent) => {
      const r = resize.current;
      if (!r) return;
      if ((event.buttons & 1) === 0) return endResize(true);
      const start = r.row.find((c) => c.id === r.id)?.width ?? 0;
      const at = stepRow(r.row, r.id, start + event.clientX - r.x, r.total);
      if (!at) return;
      r.at = at;
      setLive(at);
    };
    const onUp = () => endResize(true);
    const onCancel = () => endResize(false);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("blur", onUp);

    resize.current = {
      id,
      x,
      row: measured.row,
      total: measured.total,
      at: null,
      stop: () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onCancel);
        window.removeEventListener("blur", onUp);
      },
    };
    setResizing(id);
  }

  /* A list that goes away with an edge in hand leaves nothing listening. */
  useEffect(() => () => resize.current?.stop(), []);

  useEffect(() => {
    document.body.classList.toggle("ushabti-resizing", resizing !== null);
    return () => document.body.classList.remove("ushabti-resizing");
  }, [resizing]);

  /** One press of an arrow on a focused edge: the same step a drag takes. */
  function stepWidth(id: string, by: number) {
    const measured = measureRow();
    if (!measured) return;
    const start = measured.row.find((c) => c.id === id)?.width ?? 0;
    const at = stepRow(measured.row, id, start + by, measured.total);
    if (at) writeShares(at, measured.panel);
  }

  /* Back to the width its content gives it. The others keep theirs. */
  function resetWidth(id: string) {
    if (!(id in lensWidths)) return;
    const rest = { ...lensWidths };
    delete rest[id];
    void setWidths(rest);
  }

  return {
    columns,
    template,
    rowColumns,
    movable,
    carriedColumn,
    lineHeight,
    markerOf,
    resizing,
    startResize,
    stepWidth,
    resetWidth,
    /** What the head's own `DndContext` is handed. */
    headDnd: {
      sensors: headSensors,
      collisionDetection: underThePointer,
      modifiers: [alongTheHead],
      onDragStart: onHeadDragStart,
      onDragOver: onHeadDragOver,
      onDragEnd: onHeadDragEnd,
      onDragCancel: () => setCarried(null),
    },
  };
}
