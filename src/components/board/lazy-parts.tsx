"use client";

import dynamic from "next/dynamic";
import { lazy, Suspense, type ComponentProps, type ReactNode } from "react";
import { ready } from "./ready";
import {
  loaded,
  loadCardPanel,
  loadColumnsPanel,
  loadPickBar,
  loadRoadmapPanel,
  loadSearchPalette,
} from "./warm";

/* The parts of a board that its first paint may not draw: the canvases of the
   other view kinds, the three drawers, the search palette and the bar a pick
   draws. Each comes in its own chunk, so a board's first load does not carry
   them. Only the board's own top bar imports this, through BoardApp, Search
   and Selection; what warms a part ahead of a press is in `warm.ts`. */

/* The server draws these, and the page preloads their chunks, so a list, a
   timeline or a roadmap still arrives drawn. `dynamic()` must sit at the top
   of a module with the path written out, or the server cannot preload it. */
export const ListCanvas = dynamic(() =>
  loaded.list
    ? ready(loaded.list)
    : import("./ListCanvas").then((m) => (loaded.list = m.ListCanvas)),
);
export const TimelineCanvas = dynamic(() =>
  loaded.timeline
    ? ready(loaded.timeline)
    : import("./TimelineCanvas").then((m) => (loaded.timeline = m.TimelineCanvas)),
);
export const RoadmapCanvas = dynamic(() =>
  loaded.roadmap
    ? ready(loaded.roadmap)
    : import("./RoadmapCanvas").then((m) => (loaded.roadmap = m.RoadmapCanvas)),
);

type CardPanelProps = ComponentProps<typeof import("./CardPanel").CardPanel>;
type ColumnsPanelProps = ComponentProps<typeof import("./ColumnsPanel").ColumnsPanel>;
type RoadmapPanelProps = ComponentProps<typeof import("./RoadmapPanel").RoadmapPanel>;
type TaskPanelProps = ComponentProps<typeof import("./TaskPanel").TaskPanel>;
type SearchPaletteProps = ComponentProps<typeof import("./SearchPalette").SearchPalette>;
type PickBarProps = ComponentProps<typeof import("./PickBar").PickBar>;

/* A drawer is never on the first paint, so the server never draws one. A
   drawer whose chunk was warmed reads it in the same render, as a canvas
   does, so it opens in the same frame. One opened before that draws nothing
   until it comes. It is always the same `lazy`, so a drawer that opened
   early is not drawn again as another component once the chunk is here. */
const LazyCardPanel = lazy(() =>
  loaded.cardPanel ? ready({ default: loaded.cardPanel }) : loadCardPanel(),
);
const LazyColumnsPanel = lazy(() =>
  loaded.columnsPanel ? ready({ default: loaded.columnsPanel }) : loadColumnsPanel(),
);
const LazyRoadmapPanel = lazy(() =>
  loaded.roadmapPanel ? ready({ default: loaded.roadmapPanel }) : loadRoadmapPanel(),
);

/* The palette and the pick bar are never on the first paint either. Search
   draws its own stand-in while the palette's chunk is on its way, so the
   box takes the first key; the bar draws nothing for that moment. */
const LazySearchPalette = lazy(() =>
  loaded.searchPalette ? ready({ default: loaded.searchPalette }) : loadSearchPalette(),
);
const LazyPickBar = lazy(() =>
  loaded.pickBar ? ready({ default: loaded.pickBar }) : loadPickBar(),
);

/* The task panel is the largest part of a board, and a board opens without
   it unless the address names a task. The server still draws it for such a
   link, so the panel arrives drawn and comes alive once its chunk is here.
   It is `dynamic()` and not `lazy`, for the canvases' reason: only
   `dynamic()` puts the chunk's stylesheet in the page the server sends, so a
   `lazy` panel was painted with no CSS until its chunk came (USH-612). */
const LazyTaskPanel = dynamic(() =>
  loaded.taskPanel
    ? ready(loaded.taskPanel)
    : import("./TaskPanel").then((m) => (loaded.taskPanel = m.TaskPanel)),
);

export function CardPanel(props: CardPanelProps) {
  return (
    <Suspense fallback={null}>
      <LazyCardPanel {...props} />
    </Suspense>
  );
}

export function ColumnsPanel(props: ColumnsPanelProps) {
  return (
    <Suspense fallback={null}>
      <LazyColumnsPanel {...props} />
    </Suspense>
  );
}

export function RoadmapPanel(props: RoadmapPanelProps) {
  return (
    <Suspense fallback={null}>
      <LazyRoadmapPanel {...props} />
    </Suspense>
  );
}

export function TaskPanel(props: TaskPanelProps) {
  return (
    <Suspense fallback={null}>
      <LazyTaskPanel {...props} />
    </Suspense>
  );
}

export function SearchPalette({ waiting, ...props }: SearchPaletteProps & { waiting: ReactNode }) {
  return (
    <Suspense fallback={waiting}>
      <LazySearchPalette {...props} />
    </Suspense>
  );
}

export function PickBar(props: PickBarProps) {
  return (
    <Suspense fallback={null}>
      <LazyPickBar {...props} />
    </Suspense>
  );
}
