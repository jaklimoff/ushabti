"use client";

import { useCallback, useState, useSyncExternalStore } from "react";
import type { ViewDTO } from "@/lib/types";

const VIEW_KEY = "ushabti:view:";

/*
 * Which view each project was last left on. That is one person’s answer about
 * their own screen, so it is kept in their browser and not on the board
 * everybody shares — which makes it a store outside React, and React reads it
 * as one. The page is drawn on the server first, where no browser answers, so
 * the server’s answer is "nothing yet" and the browser’s arrives the moment it
 * takes over. Reading it in an effect instead meant writing state from one.
 *
 * The copy in memory is what answers in private mode, where the browser keeps
 * nothing: picking a view still holds for as long as the tab is open.
 */
const lastView = new Map<string, string | null>();
const lastViewWatchers = new Set<() => void>();

function readLastView(projectId: string): string | null {
  if (!lastView.has(projectId)) {
    try {
      lastView.set(projectId, window.localStorage.getItem(VIEW_KEY + projectId));
    } catch {
      lastView.set(projectId, null); /* private mode */
    }
  }
  return lastView.get(projectId) ?? null;
}

function writeLastView(projectId: string, id: string) {
  lastView.set(projectId, id);
  try {
    window.localStorage.setItem(VIEW_KEY + projectId, id);
  } catch {
    /* private mode */
  }
  for (const tell of lastViewWatchers) tell();
}

function watchLastView(tell: () => void) {
  lastViewWatchers.add(tell);
  return () => {
    lastViewWatchers.delete(tell);
  };
}

/** On the server nobody has picked one, so the board opens on the main view. */
const noLastView = () => null;

/** The open view, in the address bar, so the link to it is ready to paste. */
function writeViewAddress(id: string) {
  const url = new URL(window.location.href);
  url.searchParams.set("view", id);
  window.history.replaceState(null, "", url.toString());
}

/** Which view is open, and the way to open another. */
export function useOpenView({
  projectId,
  views,
  reads,
  initialView,
  clearPicks,
}: {
  projectId: string;
  views: ViewDTO[];
  reads: "board" | "settings";
  initialView: string | null;
  clearPicks: () => void;
}) {
  /* --- the last view of this project, and the main one behind it ------- */
  const lastViewId = useSyncExternalStore(
    watchLastView,
    useCallback(() => readLastView(projectId), [projectId]),
    noLastView,
  );
  /* A link names the view somebody else was looking at. It wins over the
     view this browser remembers until a view is picked here, and it writes
     nothing to the browser: what is remembered is this person's own answer. */
  const [linked, setLinked] = useState(initialView);
  const named = (id: string | null) => (id && views.some((v) => v.id === id) ? id : null);
  const viewId =
    named(linked) ?? named(lastViewId) ?? views.find((v) => v.isDefault)?.id ?? views[0]?.id ?? "";

  const setViewId = useCallback(
    (id: string) => {
      clearPicks();
      setLinked(null);
      writeLastView(projectId, id);
      /* A link read on landing would win again on a reload, so the address
         now names the view that was picked. */
      if (reads === "board") writeViewAddress(id);
    },
    [clearPicks, projectId, reads],
  );

  return { viewId, setViewId };
}
