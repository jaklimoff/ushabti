"use client";

import { useCallback, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { BOARD_WIDTH_DEFAULT } from "@/lib/board-width";
import {
  cardItems,
  keepKeys,
  mainBoardGroupById,
  readCardView,
  taskKeys,
  type TaskKeys,
  type TaskName,
} from "@/lib/card-view";
import { applyFilters, EMPTY_FILTERS, mergeFilters, waitingTasks } from "@/lib/filters";
import { openPartsOf, subscribeFolded } from "@/lib/fold";
import { listTree } from "@/lib/list-tree";
import type { AgentRunDTO, BoardData, ColumnWidths } from "@/lib/types";
import type { Store } from "./store-types";

/** One object for every view with no widths, so a memo keyed on it holds. */
const NO_WIDTHS: ColumnWidths = {};
const NO_OPEN_PARTS: string[] = [];
const noneOpenParts = () => NO_OPEN_PARTS;

/** What the screen shows, worked out from the board and the open view. It writes nothing. */
export function useBoardDerived(data: BoardData, viewId: string, userId: string) {
  const view = useMemo(
    () => data.views.find((v) => v.id === viewId) ?? data.views[0] ?? null,
    [data.views, viewId],
  );

  const groupProperty = useMemo(
    () => (view?.groupById ? (data.properties.find((p) => p.id === view.groupById) ?? null) : null),
    [data.properties, view],
  );

  const viewFilters = view?.filters ?? EMPTY_FILTERS;
  const lens = view?.lens ?? EMPTY_FILTERS;
  /* One answer for the screen. A filter narrows and never widens, so mine only
     goes on the end of the view's. */
  const filters = useMemo(() => mergeFilters(viewFilters, lens), [viewFilters, lens]);
  const viewSort = view?.sort ?? null;
  const lensSort = view?.lensSort ?? null;
  const lensWidths = view?.lensWidths ?? NO_WIDTHS;
  /* The slider's width, for the view it was moved on, until it is let go. */
  const [widthDraft, setWidthDraft] = useState<{ viewId: string; width: number } | null>(null);
  const boardWidth =
    widthDraft && widthDraft.viewId === view?.id
      ? widthDraft.width
      : (view?.lensBoardWidth ?? BOARD_WIDTH_DEFAULT);
  /* Mine wins while it exists, exactly as the lens is the last word on what
     this screen shows. */
  const sort = lensSort ?? viewSort;

  /*
   * The card view is read afresh here, exactly as the server reads it: a row
   * that names a property somebody has just deleted must stop holding a place
   * on the card at once, and not when the next board arrives.
   */
  const defaultGroupById = mainBoardGroupById(data.views);

  const projectCardView = useMemo(
    () => readCardView(data.cardView, data.properties, defaultGroupById),
    [data.cardView, data.properties, defaultGroupById],
  );

  /* A view with a copy of its own draws it; one without draws the project's,
     read for what the view is, and so moves when the project's moves. */
  const viewKind = view?.kind;
  const viewGroupById = view?.groupById ?? null;
  const cardView = useMemo(
    () =>
      readCardView(
        view?.cardView,
        data.properties,
        defaultGroupById,
        projectCardView,
        viewKind ? { kind: viewKind, groupById: viewGroupById } : undefined,
      ),
    [view?.cardView, data.properties, defaultGroupById, projectCardView, viewKind, viewGroupById],
  );

  const items = useMemo(
    () => cardItems(cardView, data.properties, data.rowRanks),
    [cardView, data.properties, data.rowRanks],
  );
  /* Every chip of every card reads this, so it stays the same Map until a
     key itself changes or a Tasks value names a task it lacks or no longer
     has: a value written on one task, or a task made, is no reason to draw
     the other cards again. */
  const keysRef = useRef<TaskKeys | null>(null);
  const keys = useMemo(() => {
    const next = taskKeys(data.tasks, data.archived);
    const last = keysRef.current;
    if (last && keepKeys(last, next, data.tasks, data.properties)) return last;
    keysRef.current = next;
    return next;
  }, [data.tasks, data.archived, data.properties]);

  const names = useMemo(() => {
    const map = new Map<string, TaskName>();
    for (const t of data.archived) map.set(t.id, { id: t.id, key: t.key, title: t.title });
    for (const t of data.tasks) map.set(t.id, { id: t.id, key: t.key, title: t.title });
    return map;
  }, [data.tasks, data.archived]);
  const nameOf = useCallback<Store["nameOf"]>((taskId) => names.get(taskId) ?? null, [names]);

  const cardItemsOf = useCallback<Store["cardItemsOf"]>(
    (viewId) => {
      const target = viewId ? data.views.find((v) => v.id === viewId) : undefined;
      return cardItems(
        readCardView(target?.cardView, data.properties, defaultGroupById, projectCardView, target),
        data.properties,
        data.rowRanks,
      );
    },
    [data.views, data.properties, data.rowRanks, defaultGroupById, projectCardView],
  );

  /* The day comes off the board answer and never off this browser's clock,
     so a relative date rule draws the same cards here as it did on the
     server. A board left open over midnight keeps yesterday until the next
     read, which is the price of the two renders agreeing. "Me" is read as
     the person at this screen, so one shared view is each viewer's own.
     "Agent waiting" reads the open runs of the same answer, so an answered
     question takes the card out on the read the answer rings for. */
  const waiting = useMemo(() => waitingTasks(data.runs), [data.runs]);
  const visibleTasks = useMemo(
    () =>
      applyFilters(
        data.tasks,
        filters,
        data.properties,
        data.today,
        userId,
        waiting,
        data.project.timeZone,
      ),
    [data.project.timeZone, data.properties, data.tasks, data.today, filters, userId, waiting],
  );

  /* A list that shows parts draws the parts of an open parent whether they
     pass or not, so what it draws is `listTree`'s answer and not the filter's.
     The order does not matter here, only which rows there are. */
  const nestedId = view?.kind === "list" && view.nested ? view.id : "";
  const openedParts = useSyncExternalStore(
    subscribeFolded,
    () => openPartsOf(nestedId),
    noneOpenParts,
  );
  const drawnTasks = useMemo(
    () =>
      nestedId
        ? listTree({
            tasks: data.tasks,
            passing: visibleTasks,
            order: (tasks) => tasks,
            open: new Set(openedParts),
          }).map((row) => row.task)
        : visibleTasks,
    [nestedId, data.tasks, visibleTasks, openedParts],
  );

  const runsByTask = useMemo(() => {
    const map = new Map<string, AgentRunDTO>();
    for (const run of data.runs) map.set(run.taskId, run);
    return map;
  }, [data.runs]);

  const runOf = useCallback<Store["runOf"]>(
    (taskId) => runsByTask.get(taskId) ?? null,
    [runsByTask],
  );

  const stoppedByTask = useMemo(
    () => new Map(data.stopped.map((run) => [run.taskId, run])),
    [data.stopped],
  );

  const stoppedOf = useCallback<Store["stoppedOf"]>(
    (taskId) => stoppedByTask.get(taskId) ?? null,
    [stoppedByTask],
  );

  return {
    view,
    groupProperty,
    viewFilters,
    lens,
    filters,
    viewSort,
    lensSort,
    lensWidths,
    setWidthDraft,
    boardWidth,
    sort,
    items,
    keys,
    nameOf,
    cardItemsOf,
    visibleTasks,
    drawnTasks,
    runOf,
    stoppedOf,
  };
}
