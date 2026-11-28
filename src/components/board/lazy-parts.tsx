"use client";

import dynamic from "next/dynamic";
import { lazy, Suspense, type ComponentProps } from "react";
import { loaded, loadCardPanel, loadColumnsPanel, loadRoadmapPanel } from "./warm";

/* The parts of a board that its first paint may not draw: the canvases of the
   other view kinds and the three drawers. Each comes in its own chunk, so a
   board's first load does not carry them. Only BoardApp imports this; what
   warms a part ahead of a press is in `warm.ts`. */

/* A thenable that answers at once. `lazy` suspends once on its first render
   even when the chunk is already here, because a promise answers on the next
   tick. Handed this instead, it reads the component in the same render, so a
   part whose chunk was warmed draws at once, with no fallback. */
function ready<T>(value: T): Promise<T> {
  const thenable = {
    then(ok?: (value: T) => unknown) {
      return ready(ok ? ok(value) : value);
    },
  };
  return thenable as unknown as Promise<T>;
}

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
