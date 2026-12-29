"use client";

import { useCallback, useRef, type Dispatch, type SetStateAction } from "react";
import { boardWidthOf } from "@/lib/board-width";
import { clashOf, clashSaid, mergeFilters } from "@/lib/filters";
import type { BoardData, ColumnWidths, FilterRule, ViewDTO, ViewSort } from "@/lib/types";
import type { BoardWrites, Store } from "./store-types";

/* The key of the lens's line. A task's line is keyed by its id. */
const LENS = "lens";

/** A Save for everyone that was pressed, and what it moves to the view. */
type Promote = { id: string; rules: FilterRule[]; sort: ViewSort | null; moved: boolean };

/* A rule is the same rule when it reads the same: the lens is put whole, so a
   rule made before the press arrives as a copy as often as the object. */
const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** A lens with the rules and the order that promotes which went through moved. */
function withoutMoved(
  promotes: Promote[],
  rules: FilterRule[],
  sort: ViewSort | null,
): { rules: FilterRule[]; sort: ViewSort | null } {
  let left = { rules, sort };
  for (const p of promotes) {
    if (!p.moved) continue;
    left = {
      rules: left.rules.filter((rule) => !p.rules.some((m) => sameJson(m, rule))),
      sort: p.sort && sameJson(p.sort, left.sort) ? null : left.sort,
    };
  }
  return left;
}

/** My own rules, order and widths on the open view, and the way to give them to it. */
export function useLensActions(
  data: BoardData,
  { setData, tracked, line, guarded, refresh, notify }: BoardWrites,
  view: ViewDTO | null,
  setWidthDraft: Dispatch<SetStateAction<{ viewId: string; width: number } | null>>,
) {
  /*
   * A lens is written like a filter and broadcast like nothing at all: it
   * changes one screen, so no other browser is told. The board still redraws
   * here at once, because the view it belongs to is carrying it.
   *
   * The route puts the whole lens, so my rules, my order, my widths and my
   * board width always go together: a write that left one out would take it
   * away.
   */
  /* The promotes pressed and not yet answered. A lens write made while one is
     out was made from a screen that still showed the rules it moves, so it
     leaves those out once the promote has gone through. */
  const promotes = useRef<Promote[]>([]);
  const putLens = useCallback(
    async (
      id: string,
      rules: FilterRule[],
      lensSort: ViewSort | null,
      lensWidths: ColumnWidths,
      lensBoardWidth: number,
    ) => {
      const behind = promotes.current.filter((p) => p.id === id);
      setData((current) => ({
        ...current,
        views: current.views.map((v) =>
          v.id === id ? { ...v, lens: { rules }, lensSort, lensWidths, lensBoardWidth } : v,
        ),
      }));
      /* One at a time, in the order they were made. A slider walked with the
         arrows puts a lens a key, and two puts in flight can land the wrong
         way round and keep a width the screen has already left. The line
         counts the write as out from the moment it is drawn: a read that
         lands while it waits, as the one a promote asks for does, would draw
         the lens without it. */
      await line.run(LENS, {
        send: () =>
          guarded(async () => {
            const left = withoutMoved(behind, rules, lensSort);
            await tracked.put(`/api/views/${id}/lens`, {
              filters: { rules: left.rules },
              sort: left.sort,
              widths: lensWidths,
              board: { width: lensBoardWidth },
            });
          }),
      });
    },
    [guarded, line, setData, tracked],
  );

  const setLens = useCallback<Store["setLens"]>(
    async (rules) => {
      if (!view) return;
      await putLens(view.id, rules, view.lensSort, view.lensWidths, view.lensBoardWidth);
    },
    [putLens, view],
  );

  /*
   * This one write waits for the answer and then reads the board, and it is
   * the only one that does.
   *
   * Every other write draws itself at once and puts itself back if the server
   * refuses, because the worst a refusal shows is the board the person meant.
   * A promote is refused for naming a property the view already filters, so
   * drawing it first shows two chips that fight each other over an emptied
   * board — the very screen the refusal exists to prevent — for as long as the
   * round trip takes. The toast then arrives beside a board that has moved.
   */
  const promoteLens = useCallback<Store["promoteLens"]>(async () => {
    if (!view) return;
    const id = view.id;

    /* What the route will say, said here first, so a clash this screen can
       already see costs nobody a round trip. */
    const clash = clashOf(view.filters, view.lens, data.properties);
    if (clash) return notify(clashSaid(clash));

    /* It takes its place on the lens line, so it goes out after every lens
       write made before it, and the route moves the rules this screen shows
       rather than the ones that had reached the server. */
    const promote: Promote = { id, rules: view.lens.rules, sort: view.lensSort, moved: false };
    promotes.current = [...promotes.current, promote];
    const turn = line.run(LENS, {
      send: () =>
        guarded(async () => {
          await tracked.post(`/api/views/${id}/lens/promote`);
          promote.moved = true;
          /* What the route just did, said here as well, from the board as it is
           now: a lens write made after this press reads the view it draws,
           and a view that still held the moved rules in its lens would put
           them back. The board then comes back from the server, which says
           it again. Nothing flashes, because this write waited for its
           answer. */
          setData((current) => ({
            ...current,
            views: current.views.map((v) => {
              if (v.id !== id) return v;
              const left = withoutMoved([promote], v.lens.rules, v.lensSort);
              return {
                ...v,
                filters: mergeFilters(v.filters, { rules: promote.rules }),
                sort: promote.sort ?? v.sort,
                lens: { rules: left.rules },
                lensSort: left.sort,
              };
            }),
          }));
          await refresh();
        }),
    });
    try {
      await turn;
    } finally {
      promotes.current = promotes.current.filter((p) => p !== promote);
    }
  }, [data.properties, guarded, line, notify, refresh, setData, tracked, view]);

  /* Clear takes away what narrows and orders the screen. The widths, of a
     list's columns and of a board's, stay: they hide nothing, and nobody pressing Clear on a filter meant to lose
     the columns they dragged. */
  const clearLens = useCallback<Store["clearLens"]>(async () => {
    if (!view) return;
    await putLens(view.id, [], null, view.lensWidths, view.lensBoardWidth);
  }, [putLens, view]);

  const setSort = useCallback<Store["setSort"]>(
    async (next) => {
      if (!view) return;
      await putLens(view.id, view.lens.rules, next, view.lensWidths, view.lensBoardWidth);
    },
    [putLens, view],
  );

  const setWidths = useCallback<Store["setWidths"]>(
    async (next) => {
      if (!view) return;
      await putLens(view.id, view.lens.rules, view.lensSort, next, view.lensBoardWidth);
    },
    [putLens, view],
  );

  const drawBoardWidth = useCallback<Store["drawBoardWidth"]>(
    (width) => {
      if (!view) return;
      setWidthDraft({ viewId: view.id, width: boardWidthOf(width) });
    },
    [setWidthDraft, view],
  );

  const setBoardWidth = useCallback<Store["setBoardWidth"]>(
    async (width) => {
      if (!view) return;
      setWidthDraft(null);
      const next = boardWidthOf(width);
      if (next === view.lensBoardWidth) return;
      await putLens(view.id, view.lens.rules, view.lensSort, view.lensWidths, next);
    },
    [putLens, setWidthDraft, view],
  );

  return { setLens, promoteLens, clearLens, setSort, setWidths, drawBoardWidth, setBoardWidth };
}
