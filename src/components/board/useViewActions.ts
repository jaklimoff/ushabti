"use client";

import { useCallback } from "react";
import { errorText } from "@/lib/error-text";
import { groupsAnew, startsOnCurrent } from "@/lib/filters";
import { landedAfter } from "@/lib/landed";
import type { BoardData, ViewDTO } from "@/lib/types";
import type { BoardWrites, Store } from "./store-types";

/** The views of the board, and what a view holds for everybody. */
export function useViewActions(
  data: BoardData,
  { projectId, setData, tracked, guarded, notify }: BoardWrites,
  {
    view,
    viewId,
    setViewId,
  }: { view: ViewDTO | null; viewId: string; setViewId: (id: string) => void },
) {
  const createView = useCallback<Store["createView"]>(
    async (name, kind, groupById, dates) => {
      try {
        const { view: created } = await tracked.post<{ view: ViewDTO }>(
          `/api/projects/${projectId}/views`,
          { name, kind, groupById, ...(dates ? { dates } : {}) },
        );
        setData((current) => ({ ...current, views: [...current.views, created] }));
        setViewId(created.id);
      } catch (err) {
        notify(errorText(err, "The view did not save."));
      }
    },
    [notify, projectId, setData, setViewId, tracked],
  );

  const updateView = useCallback<Store["updateView"]>(
    async (id, patch) => {
      setData((current) => ({
        ...current,
        views: current.views.map((v) => {
          if (v.id !== id) return v;
          const next = { ...v, ...patch };
          /* The route adds "is current" in the same write, and the stream
             does not ring for the tab that wrote, so the chip is drawn here
             by the same rule. */
          const group = groupsAnew(v, next)
            ? current.properties.find((p) => p.id === next.groupById)
            : undefined;
          return group
            ? { ...next, filters: startsOnCurrent(next.filters, group, current.today, next.lens) }
            : next;
        }),
      }));
      await guarded(async () => {
        await tracked.patch(`/api/views/${id}`, patch);
      });
    },
    [guarded, setData, tracked],
  );

  const setFilters = useCallback<Store["setFilters"]>(
    async (rules) => {
      if (!view) return;
      await updateView(view.id, { filters: { rules } });
    },
    [updateView, view],
  );

  const setViewSort = useCallback<Store["setViewSort"]>(
    async (next) => {
      if (!view) return;
      await updateView(view.id, { sort: next });
    },
    [updateView, view],
  );

  const deleteView = useCallback<Store["deleteView"]>(
    async (id) => {
      /* The views are taken from the state as it is when the change lands,
         not as this render drew them, so a view added or moved a moment ago
         is not put back. */
      setData((current) => ({ ...current, views: current.views.filter((v) => v.id !== id) }));
      if (viewId === id) setViewId(data.views.find((v) => v.id !== id)?.id ?? "");
      await guarded(async () => {
        await tracked.del(`/api/views/${id}`);
      });
    },
    [data.views, guarded, setData, setViewId, tracked, viewId],
  );

  const setMainView = useCallback<Store["setMainView"]>(
    async (id) => {
      setData((current) => ({
        ...current,
        views: current.views.map((v) => ({ ...v, isDefault: v.id === id })),
      }));
      await guarded(async () => {
        await tracked.patch(`/api/views/${id}`, { isDefault: true });
      });
    },
    [guarded, setData, tracked],
  );

  /*
   * The order of the views is the order of the strip, so the answer is worked
   * out here and drawn at once. The board is fetched again only if the write
   * fails.
   */
  const moveView = useCallback<Store["moveView"]>(
    async (id, overId) => {
      const landed = landedAfter(data.views, id, overId);
      if (!landed) return;

      /* The order is laid on the views as they are when it lands, so a view
         added or renamed since this render is kept. */
      setData((current) => ({
        ...current,
        views: landedAfter(current.views, id, overId)?.ordered ?? current.views,
      }));
      await guarded(async () => {
        await tracked.patch(`/api/views/${id}`, { afterId: landed.afterId });
      });
    },
    [data.views, guarded, setData, tracked],
  );

  return { createView, updateView, setFilters, setViewSort, deleteView, setMainView, moveView };
}
