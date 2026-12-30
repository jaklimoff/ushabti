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
type SearchPaletteModule = typeof import("./SearchPalette");
type PickBarModule = typeof import("./PickBar");
type FilterPanelsModule = typeof import("./FilterPanels");
type CellBoxModule = typeof import("./CellBox");

export const loaded: {
  list?: ListModule["ListCanvas"];
  timeline?: TimelineModule["TimelineCanvas"];
  roadmap?: RoadmapModule["RoadmapCanvas"];
  cardPanel?: CardPanelModule["CardPanel"];
  columnsPanel?: ColumnsPanelModule["ColumnsPanel"];
  roadmapPanel?: RoadmapPanelModule["RoadmapPanel"];
  taskPanel?: TaskPanelModule["TaskPanel"];
  searchPalette?: SearchPaletteModule["SearchPalette"];
  pickBar?: PickBarModule["PickBar"];
  filterPanels?: FilterPanelsModule;
  cellBox?: CellBoxModule["CellBox"];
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

export const loadSearchPalette = () =>
  import("./SearchPalette").then((m) => ({ default: (loaded.searchPalette = m.SearchPalette) }));
export const loadPickBar = () =>
  import("./PickBar").then((m) => ({ default: (loaded.pickBar = m.PickBar) }));
/* The filter's panel, a chip's editor and the sort's panel come as one
   chunk: they share the two-step question, and each is a press away. */
export const loadFilterPanels = () =>
  import("./FilterPanels").then((m) => (loaded.filterPanels = m));

/* The box a list's cell opens carries the value control, which a board's
   first load does not. */
export const loadCellBox = () =>
  import("./CellBox").then((m) => ({ default: (loaded.cellBox = m.CellBox) }));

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

/** Fetches the palette, ahead of `/`, Mod+K or **Find a task**. */
export function warmSearchPalette() {
  if (!loaded.searchPalette) void loadSearchPalette();
}

/** Fetches the bar a pick draws. */
export function warmPickBar() {
  if (!loaded.pickBar) void loadPickBar();
}

/** Fetches the box a list's cell opens, ahead of the press on it. */
export function warmCellBox() {
  if (!loaded.cellBox) void loadCellBox();
}

/** Fetches the panels Filter, Sort and a chip open. */
export function warmFilterPanels() {
  if (!loaded.filterPanels) void loadFilterPanels();
}

/* What an idle board fetches, in the order a person reaches for it: the
   task panel first, because opening a card is what a board is for, then the
   palette, then the rest of what opens on a press. */
const IDLE: Array<[here: () => boolean, warm: () => void]> = [
  [() => !!loaded.taskPanel, warmTaskPanel],
  [() => !!loaded.searchPalette, warmSearchPalette],
  [() => !!loaded.pickBar, warmPickBar],
  [() => !!loaded.filterPanels, warmFilterPanels],
];

/* Each fetch waits for an idle moment of its own, so none of them competes
   with the first paint or with the one before it. A browser with no idle
   callback waits a moment instead. A part already here asks for no idle
   moment at all, so a board that has them all schedules nothing. */
export function warmWhenIdle(): () => void {
  let cancel = () => {};
  function after(from: number) {
    const at = IDLE.findIndex(([here], n) => n >= from && !here());
    if (at < 0) return;
    const run = () => {
      IDLE[at][1]();
      after(at + 1);
    };
    if (typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(run, { timeout: 4000 });
      cancel = () => window.cancelIdleCallback(id);
    } else {
      const id = window.setTimeout(run, 1500);
      cancel = () => window.clearTimeout(id);
    }
  }
  after(0);
  return () => cancel();
}
