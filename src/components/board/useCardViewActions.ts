"use client";

import { useCallback } from "react";
import { defaultCardView, mainBoardGroupById } from "@/lib/card-view";
import type { CardView } from "@/lib/types";
import type { BoardWrites, Store } from "./store-types";

/** What a card shows, for the project or for one view. */
export function useCardViewActions({ projectId, setData, tracked, guarded }: BoardWrites) {
  /* A view's copy is written by its own route, beside the project's. The
     answer is not read back: the board read the stream rings for brings it. */
  const putViewCardView = useCallback(
    async (viewId: string, next: CardView | null) => {
      setData((current) => ({
        ...current,
        views: current.views.map((v) => (v.id === viewId ? { ...v, cardView: next } : v)),
      }));
      await guarded(async () => {
        await tracked.patch(`/api/views/${viewId}/card-view`, { cardView: next });
      });
    },
    [guarded, setData, tracked],
  );

  const setCardView = useCallback<Store["setCardView"]>(
    async (next, viewId) => {
      if (viewId) return putViewCardView(viewId, next);
      setData((current) => ({ ...current, cardView: next }));
      await guarded(async () => {
        await tracked.patch(`/api/projects/${projectId}/card-view`, { cardView: next });
      });
    },
    [guarded, projectId, putViewCardView, setData, tracked],
  );

  const resetCardView = useCallback<Store["resetCardView"]>(
    async (viewId) => {
      if (viewId) return putViewCardView(viewId, null);
      setData((current) => ({
        ...current,
        cardView: defaultCardView(current.properties, mainBoardGroupById(current.views)),
      }));
      await guarded(async () => {
        await tracked.patch(`/api/projects/${projectId}/card-view`, { cardView: null });
      });
    },
    [guarded, projectId, putViewCardView, setData, tracked],
  );

  return { setCardView, resetCardView };
}
