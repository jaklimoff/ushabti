"use client";

import { isEnter } from "@/lib/enter";
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MeasuringStrategy,
  PointerSensor,
  closestCenter,
  closestCorners,
  defaultDropAnimationSideEffects,
  pointerWithin,
  rectIntersection,
  useSensor,
  useSensors,
  type ClientRect,
  type CollisionDetection,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
  type DropAnimation,
  type KeyboardCoordinateGetter,
  type UniqueIdentifier,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  horizontalListSortingStrategy,
  sortableKeyboardCoordinates,
} from "@dnd-kit/sortable";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  buildColumns,
  cursorTarget,
  firstTask,
  isReachable,
  shownColumn,
  sortByPosition,
  type BoardColumn,
  type CursorStep,
} from "@/lib/board";
import { allowedColumns, seedNote, seedValues, takesCards } from "@/lib/filters";
import { keptSeeds, startsWith } from "@/lib/when";
import { isOpenOption } from "@/lib/option-dates";
import { foldedOf, noFolds, setFolded, subscribeFolded, writeFolded } from "@/lib/fold";
import { isPhone, notPhone, subscribePhone, swipeStep } from "@/lib/phone";
import { endedSaid } from "@/lib/ship";
import { sortTasks } from "@/lib/sort";
import type { PropertyDTO, TaskDTO, TaskValue } from "@/lib/types";
import { useBoard } from "./store";
import { useArrivals } from "./useArrivals";
import { useAddOption } from "./useAddOption";
import { useShipOffer } from "./useShipOffer";
import {
  COLUMN_PREFIX,
  CONTAINER_PREFIX,
  Column,
  type ComposerPlace,
  type ProgressRule,
} from "./Column";
import { ColumnStrip } from "./ColumnStrip";
import { PlusIcon } from "./icons";
import { useCursorBack, useNewTask, useShortcut } from "./keys";
import { TaskCard } from "./TaskCard";
import styles from "./board.module.css";
import { isSelect } from "@/lib/types";
import { useOpenWhenStill } from "./useOpenWhenStill";

/* One answer for a view with no starting fold, because React compares by identity. */
const NO_START: string[] = [];

const dropAnimation: DropAnimation = {
  duration: 210,
  easing: "cubic-bezier(0.18, 0.67, 0.28, 1)",
  sideEffects: defaultDropAnimationSideEffects({
    styles: { active: { opacity: "0.25" } },
  }),
};

/** Columns and cards live in one context, so each kind gets its own targets. */
/**
 * The card nearest the pointer when it sits in the gap between two cards of
 * one column, or null. In that gap only the column's body is under the
 * pointer, and dnd-kit scrolls only the ancestors of what a card is over,
 * never that node itself: a card held at the bottom edge of a long column
 * stopped scrolling for good the moment the pointer fell between two cards.
 * Below the last card the body stays the target, which is how a card reaches
 * the end of a column.
 */
function cardAcrossGap(args: Parameters<CollisionDetection>[0], overId: UniqueIdentifier) {
  const pointer = args.pointerCoordinates;
  const body = args.droppableContainers.find((c) => c.id === overId);
  if (!pointer || body?.data.current?.type !== "container") return null;
  const columnId = body.data.current.columnId;
  type Near = { card: (typeof args.droppableContainers)[number]; by: number };
  let above: Near | null = null as Near | null;
  let below: Near | null = null as Near | null;
  for (const card of args.droppableContainers) {
    if (card.data.current?.type !== "card" || card.data.current.columnId !== columnId) continue;
    const rect = args.droppableRects.get(card.id);
    if (!rect) continue;
    if (rect.bottom <= pointer.y) {
      const by = pointer.y - rect.bottom;
      if (!above || by < above.by) above = { card, by };
    } else if (rect.top >= pointer.y) {
      const by = rect.top - pointer.y;
      if (!below || by < below.by) below = { card, by };
    }
  }
  if (!above || !below) return null;
  return (above.by <= below.by ? above : below).card;
}

const collision: CollisionDetection = (args) => {
  const isColumn = args.active.data.current?.type === "column";
  const containers = args.droppableContainers.filter((c) =>
    isColumn ? c.data.current?.type === "column" : c.data.current?.type !== "column",
  );
  const scoped = { ...args, droppableContainers: containers };
  if (isColumn) return closestCenter(scoped);

  // A card follows the pointer, so the target under the pointer is the one the
  // person means. Distance alone is not enough: an empty column is as tall as
  // the board, which puts two of its corners hundreds of pixels away, so
  // closestCorners always preferred a small card in the column next door and
  // an empty column could never be dropped into.
  const under = pointerWithin(scoped);
  if (under.length === 1) {
    const gap = cardAcrossGap(scoped, under[0].id);
    if (gap) return [{ id: gap.id, data: { droppableContainer: gap, value: 0 } }];
  }
  if (under.length) return under;

  // The keyboard sensor moves a card with no pointer at all, so it needs
  // geometry. Overlap is the right measure: a card the dragged card sits on
  // top of covers most of it, while the tall column behind covers little, so
  // the card wins where there is one and the column wins where there is not.
  const overlapping = rectIntersection(scoped);
  if (overlapping.length) return overlapping;

  // Nothing overlaps at all, which happens in the gaps between the columns.
  return closestCorners(scoped);
};

/**
 * Where an arrow key takes a lifted card. Sideways it goes to the column beside
 * it, whether or not that column holds any cards.
 *
 * dnd-kit's own getter scores every target by its four corners, and an empty
 * column is as tall as the board, so its two bottom corners are hundreds of
 * pixels away. A small card one column further over won every time and a lifted
 * card jumped straight over the gap it was aimed at — the same reckoning the
 * collision above had to stop trusting, for the same reason.
 *
 * Up and down stay with dnd-kit: inside one column its answer is right. Under
 * a sort they do nothing at all, because a place inside a column is a rank and
 * a sorted board has none to write. The key is swallowed all the same, or the
 * column scrolls instead and the board reads as having jumped by itself.
 */
const liftedCardCoordinates =
  (sorted: boolean): KeyboardCoordinateGetter =>
  (event, args) => {
    const way = event.code === "ArrowLeft" ? -1 : event.code === "ArrowRight" ? 1 : 0;
    if (!way) {
      if (!sorted) return sortableKeyboardCoordinates(event, args);
      event.preventDefault();
      return undefined;
    }

    const { collisionRect, droppableContainers, droppableRects } = args.context;
    if (!collisionRect) return undefined;
    event.preventDefault();

    // The column next door is the nearest one that clears the card altogether.
    // Its own column never does, which is what keeps the card moving.
    let column: { id: string; rect: ClientRect } | null = null;
    const cards: { columnId: string; rect: ClientRect }[] = [];

    for (const entry of droppableContainers.getEnabled()) {
      const data = entry.data.current;
      const rect = droppableRects.get(entry.id);
      if (!data || !rect) continue;

      if (data.type === "card") {
        cards.push({ columnId: String(data.columnId), rect });
        continue;
      }
      if (data.type !== "container") continue;

      const beside = way > 0 ? rect.left >= collisionRect.right : rect.right <= collisionRect.left;
      const nearer =
        !column || (way > 0 ? rect.left < column.rect.left : rect.right > column.rect.right);
      if (beside && nearer) column = { id: String(data.columnId), rect };
    }

    if (!column) return undefined;

    // Inside that column the card keeps the height it was at. An empty column has
    // no card to keep it beside, so the column itself is the target.
    const middle = collisionRect.top + collisionRect.height / 2;
    let target = column.rect;
    let nearest = Number.POSITIVE_INFINITY;
    for (const card of cards) {
      if (card.columnId !== column.id) continue;
      const gap = Math.abs(card.rect.top + card.rect.height / 2 - middle);
      if (gap < nearest) {
        nearest = gap;
        target = card.rect;
      }
    }

    return { x: target.left, y: target.top };
  };

function findColumn(columns: BoardColumn[], taskId: string) {
  return columns.find((c) => c.tasks.some((t) => t.id === taskId)) ?? null;
}

/**
 * Whether a card already holds the value the column it is in stands for.
 *
 * A drop across columns writes exactly this one value, and a drop back into
 * the column the card came from writes nothing. Asked in one place, so the
 * sorted board and the board in its own order cannot answer it differently.
 *
 * A shipped sprint or release has no column, so its card sits in the empty one and is
 * already there: moving it inside that column must not take its sprint away.
 */
function landed(task: TaskDTO, property: PropertyDTO, column: BoardColumn): boolean {
  const current = task.values[property.id] ?? null;
  const wanted = column.value;
  if (column.isNone && current !== null) {
    const option = property.options.find((o) => o.id === current);
    if (option && !isOpenOption(property, option)) return true;
  }
  return property.type === "checkbox"
    ? (current === true) === (wanted === true)
    : (current ?? null) === (wanted ?? null);
}

function columnOf(columns: BoardColumn[], overId: string) {
  if (overId.startsWith(CONTAINER_PREFIX)) {
    const id = overId.slice(CONTAINER_PREFIX.length);
    return columns.find((c) => c.id === id) ?? null;
  }
  if (overId.startsWith(COLUMN_PREFIX)) {
    const id = overId.slice(COLUMN_PREFIX.length);
    return columns.find((c) => c.id === id) ?? null;
  }
  return findColumn(columns, overId);
}

/* The columns and cards are measured while something is carried, and again
   when a card moves into another column, which is what a drop reads. Measured
   always, they were measured on every move of the cursor too. One object, or
   a new one each render reads as a new configuration. */
const MEASURING = { droppable: { strategy: MeasuringStrategy.WhileDragging } };

/** The keys that move the cursor. Every other key is left alone. */
const STEPS: Record<string, CursorStep | undefined> = {
  ArrowUp: "up",
  ArrowDown: "down",
  ArrowLeft: "left",
  ArrowRight: "right",
  Home: "first",
  End: "last",
};

/** The task an event happened on, or null when it happened somewhere else. */
function cardIdOf(target: EventTarget | null): string | null {
  if (!(target instanceof HTMLElement)) return null;
  return target.closest<HTMLElement>("[data-task-id]")?.dataset.taskId ?? null;
}

const POINTER = { activationConstraint: { distance: 5 } };
const KEY_CODES = { start: ["Space"], cancel: ["Escape"], end: ["Space", "Enter"] };
/**
 * The cursor is the focused card, so moving the cursor moves focus. The card is
 * already drawn, so it is found in the page rather than held in a ref map. The
 * scroll is asked for by hand, because focus on its own scrolls a column more
 * than it has to and never scrolls the board sideways.
 */
function focusCard(root: HTMLElement | null, taskId: string) {
  const card = root?.querySelector<HTMLElement>(`[data-task-id="${taskId}"]`);
  if (!card) return;
  card.focus({ preventScroll: true });
  card.scrollIntoView({ block: "nearest", inline: "nearest" });
}

export function BoardCanvas({
  selectedTaskId,
  onOpenTask,
}: {
  selectedTaskId: string | null;
  /** Opens a task in the panel, by its id and key: a card, or the parent
      a card names. */
  onOpenTask: (task: { id: string; key: string } | null) => void;
}) {
  const {
    data,
    view,
    groupProperty,
    filters,
    visibleTasks,
    sort,
    cardItems,
    moveTask,
    setValue,
    createTask,
    togglePick,
    pickTo,
    archiveColumn,
    patchOption,
    runOf,
    stoppedOf,
    nameOf,
    isPicked,
    controlRun,
    notify,
    user,
    boardWidth,
  } = useBoard();
  const openWhenStill = useOpenWhenStill(selectedTaskId, onOpenTask);
  /* One variable on the canvas, so the width reaches every column without a
     prop: a card holds still while the slider moves. */
  const widthStyle = useMemo(
    () => ({ "--column-w": `${boardWidth}px` }) as React.CSSProperties,
    [boardWidth],
  );
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null);
  const [activeColumnId, setActiveColumnId] = useState<string | null>(null);
  const [preview, setPreview] = useState<BoardColumn[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  /* One composer at a time. The board holds it rather than each column, so
     `n` can open it in the column the cursor is in. */
  const [composing, setComposing] = useState<{ columnId: string; place: ComposerPlace } | null>(
    null,
  );
  /* The one column a phone draws. Three ways reach it — a pill, a swipe and
     the arrows — and they all write this one word, so the strip, the canvas
     and the cursor can never disagree about where the board is. */
  const [shown, setShown] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  /* Where the finger started, and the card to focus once the column it walked
     into has been drawn. Neither is state: nothing on screen reads them. */
  const touchFrom = useRef<{ x: number; y: number } | null>(null);
  const focusWanted = useRef<string | null>(null);
  const viewId = view?.id ?? "";
  const taskIds = useMemo(() => data.tasks.map((t) => t.id), [data.tasks]);
  const arrived = useArrivals(taskIds);

  /* The columns this browser has folded, for the view on screen. A fold is one
     person's answer to their own screen, so it lives in their browser and
     never in the project — nobody else's board moves. A browser that never
     folded here starts from the view's starting fold. */
  const start = view?.startFolded ?? NO_START;
  const folded = useSyncExternalStore(
    subscribeFolded,
    () => foldedOf(viewId, start),
    () => noFolds(start),
  );

  /* A window too narrow to hold two columns beside each other. The server
     draws the board it always drew, because it cannot know the width any more
     than it can know a fold, and this arrives the moment the browser takes
     over. */
  const phone = useSyncExternalStore(subscribePhone, isPhone, notPhone);

  function fold(columnId: string, on: boolean) {
    writeFolded(viewId, setFolded(folded, columnId, on));
  }

  // The filters of the view are already off `visibleTasks`, so every part of
  // the board below this line — the columns, the drag preview, the cursor —
  // sees the same board a person sees.
  //
  // The sort is applied once, over the whole board, before the tasks are put
  // into columns: `buildColumns` pushes them in the order it is given them, so
  // one pass is the order inside every column. A list already asks `sortTasks`
  // the same question, and there is no second comparator here.
  const base = useMemo(
    () =>
      allowedColumns(
        buildColumns(
          groupProperty,
          sortTasks(sortByPosition(visibleTasks), sort, cardItems, data.members, data.former),
          data.members,
          data.former,
        ),
        filters,
        groupProperty,
        data.today,
        user.id,
      ),
    [
      visibleTasks,
      sort,
      cardItems,
      data.members,
      data.former,
      data.today,
      filters,
      groupProperty,
      user.id,
    ],
  );

  /*
   * A drag writes a rank, and a sorted board is not showing ranks. So a card
   * has nowhere to be put inside its own column: the cards hold still and the
   * drop writes nothing at all. Dropping it on another column still works,
   * because that writes the column's value and no rank, and the sort then says
   * where the card lands. The chip above the board is the way back.
   */
  const sorted = sort !== null;

  /* A fold means nothing on a phone, which draws one column whole or not at
     all. What this browser folded is ignored rather than cleared, so a window
     that widens again gets its folds back. */
  const columns = useMemo(() => {
    const list = preview ?? base;
    if (phone || !folded.length) return list;
    return list.map((c) => (folded.includes(c.id) ? { ...c, folded: true } : c));
  }, [preview, base, folded, phone]);

  /* What the canvas draws. A phone draws one column, full width; every other
     width draws them all, exactly as it always did. A phone opens on the first
     column this browser has not folded, so the folds it otherwise ignores
     still say where it starts. */
  const shownId = shownColumn(columns, shown, folded);
  const drawn = useMemo(
    () => (phone ? columns.filter((c) => c.id === shownId) : columns),
    [phone, columns, shownId],
  );

  /* One column sideways, which is what a swipe asks for. */
  function page(way: -1 | 1) {
    const at = columns.findIndex((c) => c.id === shownId);
    const next = columns[at + way];
    if (at >= 0 && next) setShown(next.id);
  }

  /*
   * A column may not be dragged while a rule hides some of its neighbours. The
   * order belongs to the property, not to this view, and a drop can only name
   * the column it landed after — so through a filter it would rank the option
   * after a column somebody else cannot see, and move it on their board too.
   * You cannot reorder a list you are only being shown part of.
   */
  const partial = !!groupProperty && filters.rules.some((r) => r.propertyId === groupProperty.id);
  /* And a phone drags no column either: one column is on screen, so there is
     nothing to drag it past. */
  const columnsDraggable = isSelect(groupProperty?.type ?? "") && !partial && !phone;

  /* How many cards went is the server's number, so the board says it rather
     than the one the question named a moment ago. */
  const sweepColumn = async (propertyId: string | null, value: TaskValue) => {
    const gone = await archiveColumn(propertyId, value);
    if (gone > 0) notify(`Archived ${gone} ${gone === 1 ? "task" : "tasks"}.`, "info");
  };

  /*
   * A column may be swept only when the cards in it are the whole column. The
   * sweep names a property and a value, so under any rule the server would
   * archive tasks this board is not drawing — and the count in the question
   * would not be the count that went.
   */
  const sweepable = !!groupProperty && filters.rules.length === 0;

  /* The fold is this browser's, so it happens here, once the server has
     said yes. */
  const offerShip = useShipOffer();
  const shipOffer = (column: BoardColumn) => offerShip(column, () => fold(column.id, true));

  /* Only a select option carries dates, so only a select board shows them.
     The unit is a number property the owner named, read afresh on the
     server; the name comes from here so a rename shows at once. */
  const datedOptions = groupProperty && isSelect(groupProperty.type) ? groupProperty.options : [];
  /* A sprint past its end stays open until somebody presses Close, so its
     header says how long it has waited. A release keeps its target. */
  const endedOf = (columnId: string): string | null => {
    if (groupProperty?.type !== "iteration") return null;
    const option = datedOptions.find((o) => o.id === columnId);
    return option && !option.shippedAt ? endedSaid(option.targetAt, data.today) : null;
  };
  const countBy = data.properties.find((p) => p.id === data.project.progressBy) ?? null;
  const rule: ProgressRule = useMemo(
    () => ({
      doneWhen: data.project.doneWhen,
      countBy: countBy ? { id: countBy.id, name: countBy.name } : null,
    }),
    [data.project.doneWhen, countBy],
  );

  /* One card at a time carries the cursor, and that card is the board's only
     tab stop: Tab reaches the board once instead of once for every card, and
     the arrows do the walking. A cursor whose card left the board falls back to
     the first card, so the board is never a dead end. */
  /* Over what is drawn, so the cursor is always a card somebody can see: on a
     phone the columns that are not on screen hold no card a key can reach. */
  const cursorTaskId = useMemo(
    () => (cursor && isReachable(drawn, cursor) ? cursor : firstTask(drawn)),
    [drawn, cursor],
  );

  /* Space still lifts a card on a sorted board, because the card can still be
     carried to another column. Only the way inside a column is shut. */
  const coordinateGetter = useMemo(() => liftedCardCoordinates(sorted), [sorted]);

  /* The options are made once, or once per sort: a new options object is a
     new sensor, and a new sensor hands every card new listeners, which draws
     every card again for nothing. */
  const keyOptions = useMemo(
    () => ({ coordinateGetter, keyboardCodes: KEY_CODES }),
    [coordinateGetter],
  );
  const sensors = useSensors(
    useSensor(PointerSensor, POINTER),
    // Space picks a card up and puts it down. Enter is left alone so it can
    // still open the task.
    useSensor(KeyboardSensor, keyOptions),
  );

  /*
   * A phone drags nothing. There is one column on screen, so a card has
   * nowhere to be carried to; the panel's own control is how it moves. With
   * the sensors off, a finger going sideways is the board's and pages it,
   * instead of picking a card up five pixels in.
   */
  const active = useMemo(() => (phone ? [] : sensors), [phone, sensors]);

  useEffect(() => {
    const dragging = activeTaskId !== null || activeColumnId !== null;
    document.body.classList.toggle("ushabti-dragging", dragging);
    return () => document.body.classList.remove("ushabti-dragging");
  }, [activeTaskId, activeColumnId]);

  /* A column kept for the cards in it, but a card written into it would fail
     the filter: it takes no drop from another column and no new task. */
  const takes = (column: BoardColumn) =>
    !column.gone && takesCards(column, filters, groupProperty, data.today, user.id);

  /* A Tasks rule seeds a task that is still here, and says it by its key. */
  /* Both are worked out again only when what they read changes, not on every
     drag or resize that draws the board again. */
  const named = useMemo(() => [...data.tasks, ...data.archived], [data.tasks, data.archived]);
  const groupId = groupProperty?.id ?? null;
  const seed = useMemo(
    () => seedValues(filters, data.properties, groupId, user.id, data.today, data.members, named),
    [filters, data.properties, groupId, user.id, data.today, data.members, named],
  );
  /* What a task added to this column carries: the filter's seeds and the
     column's value, which is also how a board grouped by Type names the type. */
  const columnValue = (column: BoardColumn): Record<string, TaskValue> =>
    groupProperty && !column.isNone ? { [groupProperty.id]: column.value } : {};
  /* Only the seeds the task keeps: a column of Type Story hides Severity, and
     a seed the server drops would be named and then not be there. */
  const seedOf = (column: BoardColumn) =>
    keptSeeds(seed, columnValue(column), data.project.typeBy, data.properties);
  const sentTo = (column: BoardColumn): Record<string, TaskValue> => ({
    ...seedOf(column),
    ...columnValue(column),
  });
  /* The defaults are the server's to write; the note only says them. */
  const addNoteOf = (column: BoardColumn) =>
    seedNote(
      seedOf(column),
      data.properties,
      data.members,
      startsWith(data.project.typeBy, sentTo(column), data.properties),
      named,
    );

  const activeTask = activeTaskId ? (data.tasks.find((t) => t.id === activeTaskId) ?? null) : null;
  const activeParent = activeTask?.parentId ? nameOf(activeTask.parentId) : null;
  const activeColumn = activeColumnId
    ? (columns.find((c) => c.id === activeColumnId) ?? null)
    : null;

  function onDragStart(event: DragStartEvent) {
    const type = event.active.data.current?.type;
    setPreview(base.map((c) => ({ ...c, tasks: [...c.tasks] })));
    if (type === "column") setActiveColumnId(String(event.active.data.current?.columnId));
    else setActiveTaskId(String(event.active.id));
  }

  function onDragOver(event: DragOverEvent) {
    const { active, over } = event;
    if (!over || active.data.current?.type === "column") return;

    const activeId = String(active.id);
    const overId = String(over.id);

    setPreview((current) => {
      if (!current) return current;
      const from = findColumn(current, activeId);
      const to = columnOf(current, overId);
      if (!from || !to || from.id === to.id) return current;

      const task = from.tasks.find((t) => t.id === activeId);
      if (!task) return current;
      /* A card that would vanish where it landed is not let in. The preview
         is what the drop reads, so it keeps the card where it was. */
      if (groupProperty && !landed(task, groupProperty, to) && !takes(to)) return current;

      const overIndex = to.tasks.findIndex((t) => t.id === overId);
      let insertAt = to.tasks.length;
      if (overIndex >= 0) {
        const rect = active.rect.current.translated;
        const below = rect ? rect.top > over.rect.top + over.rect.height / 2 : false;
        insertAt = overIndex + (below ? 1 : 0);
      }

      return current.map((column) => {
        if (column.id === from.id) {
          return { ...column, tasks: column.tasks.filter((t) => t.id !== activeId) };
        }
        if (column.id === to.id) {
          const next = column.tasks.filter((t) => t.id !== activeId);
          next.splice(Math.min(insertAt, next.length), 0, task);
          return { ...column, tasks: next };
        }
        return column;
      });
    });
  }

  function onDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    const snapshot = preview;
    setActiveTaskId(null);
    setActiveColumnId(null);

    if (!over || !snapshot) {
      setPreview(null);
      return;
    }

    /* ---- column reorder ------------------------------------------- */
    if (active.data.current?.type === "column") {
      const fromId = String(active.data.current.columnId);
      const toId = String(over.data.current?.columnId ?? "");
      const fromIndex = snapshot.findIndex((c) => c.id === fromId);
      const toIndex = snapshot.findIndex((c) => c.id === toId);
      if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) {
        setPreview(null);
        return;
      }
      const ordered = arrayMove(snapshot, fromIndex, toIndex);
      const at = ordered.findIndex((c) => c.id === fromId);
      let afterId: string | null = null;
      for (let i = at - 1; i >= 0; i -= 1) {
        if (!ordered[i].isNone) {
          afterId = ordered[i].id;
          break;
        }
      }
      setPreview(ordered);
      /* Only this drag's preview: another drag may have begun before the
         answer came, and its preview is not this one's to clear. */
      void patchOption(fromId, { afterId }).finally(() =>
        setPreview((now) => (now === ordered ? null : now)),
      );
      return;
    }

    /* ---- card move -------------------------------------------------- */
    const activeId = String(active.id);
    const overId = String(over.id);
    const target = findColumn(snapshot, activeId);
    if (!target) {
      setPreview(null);
      return;
    }

    const held = data.tasks.find((t) => t.id === activeId);

    /*
     * A sorted board writes the column the card landed on and nothing else.
     * Back in the column it came from there is nothing to write, because the
     * place a card has in a sorted column was never the drag's to give.
     */
    if (sorted) {
      setPreview(null);
      if (!groupProperty || !held || landed(held, groupProperty, target)) return;
      takeOver(activeId);
      void setValue(activeId, groupProperty.id, target.value);
      return;
    }

    let ordered = target.tasks;
    if (overId === CONTAINER_PREFIX + target.id) {
      // Dropped on the free space under the cards. If the card comes from
      // another column it is already last, but a card from this same column
      // has not moved yet, so send it to the end.
      const from = ordered.findIndex((t) => t.id === activeId);
      if (from >= 0 && from !== ordered.length - 1) {
        ordered = arrayMove(ordered, from, ordered.length - 1);
      }
    } else if (overId !== activeId) {
      const from = ordered.findIndex((t) => t.id === activeId);
      const to = ordered.findIndex((t) => t.id === overId);
      if (from >= 0 && to >= 0) ordered = arrayMove(ordered, from, to);
    }

    const index = ordered.findIndex((t) => t.id === activeId);
    const beforeId = ordered[index + 1]?.id ?? null;
    const afterId = ordered[index - 1]?.id ?? null;

    const values: Record<string, TaskValue> = {};
    if (groupProperty && held && !landed(held, groupProperty, target)) {
      values[groupProperty.id] = target.value;
    }

    const unchanged =
      Object.keys(values).length === 0 &&
      base.find((c) => c.id === target.id)?.tasks.findIndex((t) => t.id === activeId) === index;

    setPreview(null);
    if (unchanged) return;

    takeOver(activeId);
    void moveTask({ taskId: activeId, beforeId, afterId, values });
  }

  /* Moving a card an agent holds takes it over. The run ends, the agent reads
     that on its next report, and the person owns the card again. The toast
     waits for the answer, so a take-over that failed is never announced. */
  function takeOver(taskId: string) {
    const run = runOf(taskId);
    if (!run) return;
    const task = data.tasks.find((t) => t.id === taskId);
    const said = `You took ${task?.key ?? "the task"} over from ${run.agent.name}.`;
    void controlRun(run.id, "take_over").then((heard) => heard && notify(said, "info"));
  }

  async function addTask(column: BoardColumn, title: string, atTop: boolean) {
    // The filter decides everything the column does not, so a task added to a
    // filtered board is not hidden by the filter it was added under.
    const values = sentTo(column);
    const neighbour = atTop ? null : (column.tasks.at(-1)?.id ?? null);
    const opens = openWhenStill();
    const task = await createTask({ title, values, afterId: neighbour, atTop });
    opens(task);
  }

  /*
   * Picking one card, and picking a run of them.
   *
   * Shift is the only thing that means "and the ones in between", so a plain
   * press is always one card. The run is measured inside one column, because
   * a run across two columns is two runs: the cards between them on screen are
   * not the cards between them in any order the board keeps.
   */
  function pickCard(taskId: string, event: React.MouseEvent, columnTaskIds: string[]) {
    if (event.shiftKey) pickTo(taskId, columnTaskIds, selectedTaskId);
    else togglePick(taskId);
  }

  /* `x` picks the card the cursor is on, and puts it back. It is the whole
     keyboard route into a pick: the checks are not tab stops, because the
     board has one. */
  useShortcut("x", () => {
    if (activeTaskId || activeColumnId) return;
    if (cursorTaskId) togglePick(cursorTaskId);
  });

  /* `n` makes a task where the cursor is: the top of its column, which is
     where the header's own button puts one. With no cursor, or in a column
     that takes no new task, the first column that does. */
  useNewTask(() => {
    if (activeTaskId || activeColumnId) return;
    const here = drawn.find((c) => c.tasks.some((t) => t.id === cursorTaskId));
    const column = here && takes(here) ? here : drawn.find((c) => !c.folded && takes(c));
    if (column) setComposing({ columnId: column.id, place: "top" });
  });

  /*
   * The card the arrows walked into is in a column a phone was not drawing,
   * so it is not in the page until this render. Focus has to wait for it.
   */
  useEffect(() => {
    const taskId = focusWanted.current;
    if (!taskId) return;
    focusWanted.current = null;
    focusCard(scrollRef.current, taskId);
  });

  useCursorBack(selectedTaskId, (taskId) => {
    const back = isReachable(drawn, taskId) ? taskId : cursorTaskId;
    if (!back) return;
    setCursor(back);
    focusCard(scrollRef.current, back);
  });

  /* Focus and the cursor are the same thing, so a click or a Tab onto a card
     moves the cursor with it. */
  function onCardFocus(event: React.FocusEvent<HTMLDivElement>) {
    const id = cardIdOf(event.target);
    if (id) setCursor(id);
  }

  function onCardKeys(event: React.KeyboardEvent<HTMLDivElement>) {
    // While a card is lifted the arrows belong to the drag sensor.
    if (activeTaskId || activeColumnId) return;
    const step = STEPS[event.key];
    if (!step) return;
    // Keys typed in a composer, and keys on a column button, are not ours.
    const from = cardIdOf(event.target);
    if (!from) return;

    // Without this the column scrolls under the cursor.
    event.preventDefault();
    /* Over every column, drawn or not: `cursorTarget` already walks sideways
       over the whole board, so a phone pages by following where it lands
       rather than by counting columns itself. No second walker. */
    const next = cursorTarget(columns, from, step);
    if (!next || next === from) return;
    setCursor(next);

    const into = findColumn(columns, next);
    if (phone && into && into.id !== shownId) {
      setShown(into.id);
      focusWanted.current = next;
      return;
    }
    focusCard(scrollRef.current, next);
  }

  /*
   * A sideways swipe pages the board; an up or down one is the column
   * scrolling and nothing else. Nothing is prevented here, so a finger on a
   * card that means to scroll still scrolls. The task panel lies over this
   * canvas rather than inside it, so a swipe in the panel never reaches here.
   */
  function onTouchStart(event: React.TouchEvent<HTMLDivElement>) {
    const finger = event.touches.length === 1 ? event.touches[0] : null;
    touchFrom.current = finger ? { x: finger.clientX, y: finger.clientY } : null;
  }

  function onTouchEnd(event: React.TouchEvent<HTMLDivElement>) {
    const from = touchFrom.current;
    touchFrom.current = null;
    const finger = event.changedTouches[0];
    if (!phone || !from || !finger) return;
    const way = swipeStep(finger.clientX - from.x, finger.clientY - from.y);
    if (way) page(way);
  }

  if (!groupProperty) {
    return (
      <div className={styles.canvasWrap}>
        <div className={styles.blank}>
          This view has no grouping property. Open the project settings and point it at a select,
          person or checkbox property.
        </div>
      </div>
    );
  }

  return (
    <DndContext
      id="ushabti-board"
      sensors={active}
      collisionDetection={collision}
      measuring={MEASURING}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDragEnd={onDragEnd}
      onDragCancel={() => {
        setActiveTaskId(null);
        setActiveColumnId(null);
        setPreview(null);
      }}
      autoScroll={{ threshold: { x: 0.18, y: 0.2 }, acceleration: 14 }}
    >
      {/* Below the filter chips and above the canvas, because it says which
          part of this view is on screen. The way to a new column comes with
          it: the canvas has no room for one beside a full-width column. */}
      {phone && (
        <ColumnStrip columns={columns} shownId={shownId} onShow={setShown}>
          <AddColumn />
        </ColumnStrip>
      )}

      <div className={styles.canvasWrap}>
        <div
          className={styles.canvas}
          data-testid="board-canvas"
          style={widthStyle}
          ref={scrollRef}
          onFocus={onCardFocus}
          onKeyDown={onCardKeys}
          onTouchStart={onTouchStart}
          onTouchEnd={onTouchEnd}
        >
          <SortableContext
            items={drawn.map((c) => COLUMN_PREFIX + c.id)}
            strategy={horizontalListSortingStrategy}
          >
            {drawn.map((column) => (
              <Column
                key={column.id}
                column={column}
                addNote={addNoteOf(column)}
                selectedTaskId={selectedTaskId}
                cursorTaskId={cursorTaskId}
                arrived={arrived}
                draggable={columnsDraggable && !column.isNone && !column.folded}
                frozen={sorted}
                composing={composing?.columnId === column.id ? composing.place : null}
                onCompose={(place) => setComposing(place ? { columnId: column.id, place } : null)}
                onOpenTask={onOpenTask}
                onPickTask={(taskId, event) =>
                  pickCard(
                    taskId,
                    event,
                    column.tasks.map((t) => t.id),
                  )
                }
                onAddTask={takes(column) ? addTask : null}
                onArchiveAll={
                  sweepable ? () => void sweepColumn(groupProperty?.id ?? null, column.value) : null
                }
                onFold={(on) => fold(column.id, on)}
                dates={datedOptions.find((o) => o.id === column.id) ?? null}
                ended={endedOf(column.id)}
                rule={rule}
                ship={shipOffer(column)}
              />
            ))}
          </SortableContext>
          {!phone && <AddColumn />}
        </div>
      </div>

      <DragOverlay dropAnimation={dropAnimation} zIndex={300}>
        {activeTask && (
          <TaskCard
            task={activeTask}
            parentKey={activeParent?.key ?? null}
            parentTitle={activeParent?.title ?? null}
            run={runOf(activeTask.id)}
            stopped={stoppedOf(activeTask.id)}
            picked={isPicked(activeTask.id)}
            overlay
          />
        )}
        {activeColumn && (
          <div className={styles.column} style={{ ...widthStyle, boxShadow: "var(--shadow-drag)" }}>
            <div className={styles.colHead}>
              <span style={{ width: 10 }} />
              <span className={styles.colTitle}>
                <span className={styles.colDot} style={{ background: activeColumn.color }} />
                <span className={styles.colName}>{activeColumn.name}</span>
              </span>
              <span className={styles.colCount}>{activeColumn.tasks.length}</span>
            </div>
          </div>
        )}
      </DragOverlay>
    </DndContext>
  );
}

function AddColumn() {
  const { groupProperty } = useBoard();
  const add = useAddOption();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");

  if (!groupProperty || !isSelect(groupProperty.type)) return null;

  async function commit() {
    const trimmed = name.trim();
    setName("");
    setAdding(false);
    if (trimmed) await add(trimmed);
  }

  return (
    <div className={styles.addColumn} data-testid="add-column">
      {adding ? (
        <div className={styles.addColumnForm}>
          <input
            className={styles.popInput}
            autoFocus
            value={name}
            placeholder="Column name"
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (isEnter(e)) void commit();
              if (e.key === "Escape") {
                setName("");
                setAdding(false);
              }
            }}
          />
          <div className={styles.row}>
            <button className={styles.primary} onClick={() => void commit()}>
              Add column
            </button>
            <button
              className={styles.ghost}
              onClick={() => {
                setName("");
                setAdding(false);
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <button className={styles.addColumnButton} onClick={() => setAdding(true)}>
          <PlusIcon />
          <span className={styles.addColumnWord}>New column</span>
        </button>
      )}
    </div>
  );
}
