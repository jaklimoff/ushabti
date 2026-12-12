/**
 * What the search palette's pane says about a view: its kind, what it is set
 * to, and for a board its columns drawn small.
 *
 * It reads only what the board already holds, so moving the cursor through
 * the views asks the server nothing. The tasks, the columns and the counts go
 * through the same rules the view draws with — `applyFilters`, `sortTasks`,
 * `buildColumns` and `allowedColumns` — so the pane never disagrees with the
 * view it opens. It reads the view's own filters and sort, the team's, and
 * never a person's lens: the lens the board carries is the open view's only.
 */

import { buildColumns, sortByPosition } from "./board";
import { cardAccent, type CardItem } from "./card-view";
import {
  allowedColumns,
  applyFilters,
  describeRule,
  filterProperties,
  waitingTasks,
} from "./filters";
import { sortLabel, sortTasks } from "./sort";
import { GROUPED_KINDS, type BoardData, type ViewDTO, type ViewKind } from "./types";

/** How many columns the pane draws before it says how many more. */
export const MINI_COLUMNS = 4;

/** The kind as the head says it: "View · a board". */
export const KIND_SAID: Record<ViewKind, string> = {
  board: "a board",
  list: "a list",
  roadmap: "a roadmap",
  timeline: "a timeline",
};

export type MiniColumn = {
  id: string;
  name: string;
  count: number;
  /** One colour a task, the one its card wears, or null for none. */
  bars: (string | null)[];
};

export type ViewPane = {
  kind: string;
  /** The label and the name of the property the view's columns or rows follow. */
  follows: { label: string; name: string } | null;
  /** Each rule in the words its chip says. Empty means "None". */
  filters: string[];
  /** The order in the words its chip says, or null for "By hand". */
  sort: string | null;
  /** A board's columns, at most `MINI_COLUMNS`. Empty for any other kind. */
  columns: MiniColumn[];
  /** How many columns of a board the pane leaves out. */
  more: number;
  /** How many tasks the view shows. */
  shown: number;
};

export function viewPane(
  view: ViewDTO,
  data: Pick<
    BoardData,
    "tasks" | "archived" | "properties" | "members" | "former" | "today" | "runs" | "project"
  >,
  viewer: string | null,
  items: CardItem[],
): ViewPane {
  const former = data.former ?? [];
  const grouped = GROUPED_KINDS.includes(view.kind);
  const group =
    grouped && view.groupById
      ? (data.properties.find((p) => p.id === view.groupById) ?? null)
      : null;

  const visible = applyFilters(
    data.tasks,
    view.filters,
    data.properties,
    data.today,
    viewer,
    waitingTasks(data.runs),
    data.project.timeZone,
  );

  const asked = filterProperties(data.properties);
  const names = [...data.tasks, ...data.archived];
  const filters = view.filters.rules.flatMap((rule) => {
    const property = asked.find((p) => p.id === rule.propertyId);
    return property ? [describeRule(rule, property, data.members, former, names)] : [];
  });

  const order = view.sort ? sortLabel(view.sort, items) : null;

  let columns: MiniColumn[] = [];
  let more = 0;
  if (view.kind === "board") {
    const all = allowedColumns(
      buildColumns(
        group,
        sortTasks(sortByPosition(visible), view.sort, items, data.members, former),
        data.members,
        former,
      ),
      view.filters,
      group,
      data.today,
      viewer,
    );
    more = Math.max(0, all.length - MINI_COLUMNS);
    columns = all.slice(0, MINI_COLUMNS).map((column) => ({
      id: column.id,
      name: column.name,
      count: column.tasks.length,
      bars: column.tasks.map((task) => cardAccent(items, task, data.members, former)),
    }));
  }

  return {
    kind: KIND_SAID[view.kind],
    follows: group
      ? { label: view.kind === "roadmap" ? "Rows" : "Columns", name: group.name }
      : null,
    filters,
    sort: order ? `${order.name}, ${order.way}` : null,
    columns,
    more,
    shown: visible.length,
  };
}
