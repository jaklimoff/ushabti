import type { ViewKind } from "@/lib/types";

/* What `lazy-parts.tsx` has fetched, and the fetches themselves. They sit
   apart from it because the roadmap canvas warms its drawer: imported from
   there, the canvas's own chunk would name the drawers and the other
   canvases, and the CSS chunking reads that order and hoists their sheets
   into a sheet every page loads. Nothing here imports a component. */

type ListModule = typeof import("./ListCanvas");
type TimelineModule = typeof import("./TimelineCanvas");
type RoadmapModule = typeof import("./RoadmapCanvas");
type CardPanelModule = typeof import("./CardPanel");
type ColumnsPanelModule = typeof import("./ColumnsPanel");
type RoadmapPanelModule = typeof import("./RoadmapPanel");
type TaskPanelModule = typeof import("./TaskPanel");

export const loaded: {
  list?: ListModule["ListCanvas"];
  timeline?: TimelineModule["TimelineCanvas"];
  roadmap?: RoadmapModule["RoadmapCanvas"];
  cardPanel?: CardPanelModule["CardPanel"];
  columnsPanel?: ColumnsPanelModule["ColumnsPanel"];
  roadmapPanel?: RoadmapPanelModule["RoadmapPanel"];
  taskPanel?: TaskPanelModule["TaskPanel"];
} = {};

export const loadList = () => import("./ListCanvas").then((m) => (loaded.list = m.ListCanvas));
export const loadTimeline = () =>
  import("./TimelineCanvas").then((m) => (loaded.timeline = m.TimelineCanvas));
export const loadRoadmap = () =>
  import("./RoadmapCanvas").then((m) => (loaded.roadmap = m.RoadmapCanvas));
export const loadCardPanel = () =>
  import("./CardPanel").then((m) => ({ default: (loaded.cardPanel = m.CardPanel) }));
export const loadColumnsPanel = () =>
  import("./ColumnsPanel").then((m) => ({ default: (loaded.columnsPanel = m.ColumnsPanel) }));
export const loadRoadmapPanel = () =>
  import("./RoadmapPanel").then((m) => ({ default: (loaded.roadmapPanel = m.RoadmapPanel) }));

export const loadTaskPanel = () =>
  import("./TaskPanel").then((m) => ({ default: (loaded.taskPanel = m.TaskPanel) }));

/** Fetches the canvas a view of this kind draws, ahead of the press. */
export function warmCanvas(kind: ViewKind) {
  if (kind === "list" && !loaded.list) void loadList();
  else if (kind === "timeline" && !loaded.timeline) void loadTimeline();
  else if (kind === "roadmap" && !loaded.roadmap) void loadRoadmap();
}

/** Fetches the drawer the Card or Columns button of this kind opens. */
export function warmDrawer(kind: ViewKind) {
  if (kind === "list") {
    if (!loaded.columnsPanel) void loadColumnsPanel();
  } else if (!loaded.cardPanel) void loadCardPanel();
}

/** Fetches the list a roadmap bar opens. */
export function warmRoadmapPanel() {
  if (!loaded.roadmapPanel) void loadRoadmapPanel();
}

/** Fetches the task panel, ahead of the press that opens a card. */
export function warmTaskPanel() {
  if (!loaded.taskPanel) void loadTaskPanel();
}

/* The panel is what a board opens most, so an idle board fetches it before
   anybody reaches for a card. A browser with no idle callback waits a moment
   instead, so the fetch never competes with the first paint. */
export function warmTaskPanelWhenIdle(): () => void {
  if (loaded.taskPanel) return () => {};
  if (typeof window.requestIdleCallback === "function") {
    const id = window.requestIdleCallback(warmTaskPanel, { timeout: 4000 });
    return () => window.cancelIdleCallback(id);
  }
  const id = window.setTimeout(warmTaskPanel, 1500);
  return () => window.clearTimeout(id);
}
