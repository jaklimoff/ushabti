import { lazy } from "react";
import { ready } from "./ready";
import { loaded, loadFilterPanels } from "./warm";

/* The panels Filter, Sort and a chip open are not on the first paint, so
   they come in a chunk of their own and the first load carries only the
   buttons and the chips. An idle board has fetched it, and so has a pointer
   or the focus on one of them; a press before that draws the panel the
   moment it comes. */
type Panels = typeof import("./FilterPanels");
function panel<K extends "Ask" | "PickRule" | "SortMenu">(name: K) {
  return lazy(() =>
    loaded.filterPanels
      ? ready({ default: loaded.filterPanels[name] as Panels[K] })
      : loadFilterPanels().then((m) => ({ default: m[name] as Panels[K] })),
  );
}
export const LazyAsk = panel("Ask");
export const LazyPickRule = panel("PickRule");
export const LazySortMenu = panel("SortMenu");
