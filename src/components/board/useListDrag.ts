"use client";

import {
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  defaultDropAnimationSideEffects,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragStartEvent,
  type DropAnimation,
  type KeyboardCoordinateGetter,
} from "@dnd-kit/core";
import {
  arrayMove,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
  type SortingStrategy,
} from "@dnd-kit/sortable";
import { useEffect, useMemo, useState, type RefObject } from "react";
import type { TreeRow } from "@/lib/list-tree";
import type { TaskDTO } from "@/lib/types";
import type { useBoard } from "./store";

type Board = ReturnType<typeof useBoard>;

const dropAnimation: DropAnimation = {
  duration: 210,
  easing: "cubic-bezier(0.18, 0.67, 0.28, 1)",
  sideEffects: defaultDropAnimationSideEffects({
    styles: { active: { opacity: "0.25" } },
  }),
};

/* Made once: a new options object is a new sensor, and a new sensor hands
   every row new listeners, which draws every row again for nothing. */
const ROW_POINTER = { activationConstraint: { distance: 5 } };
/*
 * Which rows a lifted row may land among. A flat list is one set; a tree is
 * the top rows, and each parent's parts apart. Every row carries its word in
 * its sortable data, so the limit needs nothing but the drag itself.
 */
const FLAT = "list";
const TOP = "top";
export function peersOf(row: TreeRow | undefined): string {
  if (!row) return FLAT;
  return row.depth === 1 ? `in:${row.task.parentId}` : TOP;
}
const peersOfDrag = (data: { current?: Record<string, unknown> | null } | undefined) =>
  data?.current?.peers;

/*
 * dnd-kit's own `closestCenter`, over the rows the lifted one may land
 * among. The collision is not changed; only the targets are.
 */
const amongPeers: CollisionDetection = (args) => {
  const peers = peersOfDrag(args.active.data);
  return closestCenter({
    ...args,
    droppableContainers: args.droppableContainers.filter((c) => peersOfDrag(c.data) === peers),
  });
};

/* The arrows of a lifted row step only among the same rows, so the keys
   cannot carry a part where the pointer could not drop it. */
const peerKeys: KeyboardCoordinateGetter = (event, args) => {
  const all = args.context.droppableContainers;
  const peers = peersOfDrag(args.context.active?.data);
  const only = all.getEnabled().filter((c) => peersOfDrag(c.data) === peers);
  const limited = { getEnabled: () => only, get: (id: string | number) => all.get(id) };
  return sortableKeyboardCoordinates(event, {
    ...args,
    context: { ...args.context, droppableContainers: limited as unknown as typeof all },
  });
};

const ROW_KEYS = {
  coordinateGetter: peerKeys,
  keyboardCodes: { start: ["Space"], cancel: ["Escape"], end: ["Space", "Enter"] },
};

/**
 * The drag of a row: what is lifted, the rows while it is, and the one rank
 * a drop writes.
 */
export function useListDrag({
  base,
  tree,
  treeOf,
  tasks,
  gridRef,
  runOf,
  controlRun,
  notify,
  moveTask,
}: {
  /** The rows as they stand before a drag, in the order on screen. */
  base: TaskDTO[];
  tree: TreeRow[] | null;
  treeOf: Map<string, TreeRow>;
  tasks: TaskDTO[];
  gridRef: RefObject<HTMLDivElement | null>;
  runOf: Board["runOf"];
  controlRun: Board["controlRun"];
  notify: Board["notify"];
  moveTask: Board["moveTask"];
}) {
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null);
  const [preview, setPreview] = useState<TaskDTO[] | null>(null);
  /* The lifted row is drawn outside the grid, so it is handed the columns as
     they stand in pixels. */
  const [liftedCols, setLiftedCols] = useState<string | null>(null);

  /* An open parent that is lifted carries its parts with it, in the lifted
     copy, so they leave the rows until it is let go. */
  const liftedParent = activeTaskId && treeOf.get(activeTaskId)?.open ? activeTaskId : null;
  const shown = useMemo(
    () => (tree && liftedParent ? tree.filter((r) => r.task.parentId !== liftedParent) : tree),
    [tree, liftedParent],
  );
  const liftedParts = useMemo(
    () => (liftedParent && tree ? tree.filter((r) => r.task.parentId === liftedParent) : []),
    [tree, liftedParent],
  );

  /*
   * A top row passes a whole parent, its parts too. dnd-kit's list strategy
   * lands a row going down right after the row it is over, which would draw
   * it between a parent and its parts, so the over row is read as the end of
   * its parent's block. Going up, the block already starts there.
   */
  const rowStrategy = useMemo<SortingStrategy>(() => {
    if (!shown) return verticalListSortingStrategy;
    const blockEnd = shown.map((row, at) => {
      let end = at;
      if (row.depth === 0) while (shown[end + 1]?.depth === 1) end += 1;
      return end;
    });
    return (args) =>
      args.overIndex > args.activeIndex &&
      shown[args.activeIndex]?.depth === 0 &&
      shown[args.overIndex]?.depth === 0
        ? verticalListSortingStrategy({ ...args, overIndex: blockEnd[args.overIndex] })
        : verticalListSortingStrategy(args);
  }, [shown]);

  const sensors = useSensors(
    useSensor(PointerSensor, ROW_POINTER),
    // Space picks a row up and puts it down. Enter is left alone so it can
    // still open the task.
    //
    // dnd-kit's own coordinate getter is right here, and the board's is not:
    // `liftedCardCoordinates` exists to beat a column that is as tall as the
    // board and loses every sum of corner distances. A single vertical list has
    // no such container. Do not unify the two.
    useSensor(KeyboardSensor, ROW_KEYS),
  );

  useEffect(() => {
    document.body.classList.toggle("ushabti-dragging", activeTaskId !== null);
    return () => document.body.classList.remove("ushabti-dragging");
  }, [activeTaskId]);

  const activeTask = activeTaskId ? (tasks.find((t) => t.id === activeTaskId) ?? null) : null;

  function onDragStart(event: DragStartEvent) {
    /* A grid's computed template is its tracks as laid out, in pixels. */
    setLiftedCols(gridRef.current ? getComputedStyle(gridRef.current).gridTemplateColumns : null);
    setPreview([...base]);
    setActiveTaskId(String(event.active.id));
  }

  function onDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    const activeId = String(active.id);
    /* In a tree a row lands among its peers only, and its neighbours are
       named among them, so the rank says where it is among its siblings. */
    const lifted = shown?.find((r) => r.task.id === activeId);
    const snapshot = shown
      ? shown.filter((r) => peersOf(r) === peersOf(lifted)).map((r) => r.task)
      : preview;
    setActiveTaskId(null);
    setPreview(null);
    if (!over || !snapshot) return;

    const overId = String(over.id);
    const from = snapshot.findIndex((t) => t.id === activeId);
    const to = snapshot.findIndex((t) => t.id === overId);
    if (from < 0 || to < 0 || from === to) return;

    const ordered = arrayMove(snapshot, from, to);
    const at = ordered.findIndex((t) => t.id === activeId);

    /*
     * The neighbours are named by id, never by index, so a filtered list ranks
     * the row beside the row a person can see and leaves the hidden tasks
     * between them where they are.
     */
    const beforeId = ordered[at + 1]?.id ?? null;
    const afterId = ordered[at - 1]?.id ?? null;

    // Moving a task an agent holds takes it over, the same as on the board. A
    // list that quietly reordered a held row would be the one place that leaks.
    const run = runOf(activeId);
    if (run) {
      const task = tasks.find((t) => t.id === activeId);
      const said = `You took ${task?.key ?? "the task"} over from ${run.agent.name}.`;
      void controlRun(run.id, "take_over").then((heard) => heard && notify(said, "info"));
    }

    void moveTask({ taskId: activeId, beforeId, afterId });
  }

  return {
    activeTaskId,
    activeTask,
    preview,
    shown,
    liftedParts,
    liftedCols,
    rowStrategy,
    dropAnimation,
    /** What the rows' `DndContext` is handed. */
    rowDnd: {
      sensors,
      collisionDetection: amongPeers,
      onDragStart,
      onDragEnd,
      onDragCancel: () => {
        setActiveTaskId(null);
        setPreview(null);
      },
    },
  };
}
