import { describe, expect, it } from "vitest";
import { buildColumns, sortByPosition } from "../board";
import { cardItems, defaultCardView } from "../card-view";
import { allowedColumns, applyFilters } from "../filters";
import {
  GROUPED_KINDS,
  VIEW_KINDS,
  type BoardData,
  type FilterRule,
  type PropertyDTO,
  type TaskDTO,
  type ViewDTO,
  type ViewKind,
} from "../types";
import { MINI_COLUMNS, viewPane } from "../view-pane";

function option(id: string, name: string, position: string): PropertyDTO["options"][number] {
  return {
    id,
    name,
    color: "#9aa0aa",
    icon: null,
    position,
    startAt: null,
    targetAt: null,
    shippedAt: null,
    note: null,
  };
}

const status: PropertyDTO = {
  id: "p-status",
  name: "Status",
  type: "select",
  position: "V",
  config: {},
  options: [
    option("o-a", "Backlog", "a"),
    option("o-b", "Todo", "b"),
    option("o-c", "Doing", "c"),
    option("o-d", "Review", "d"),
    option("o-e", "Done", "e"),
    option("o-f", "Shelved", "f"),
  ],
};

const size: PropertyDTO = {
  id: "p-size",
  name: "Size",
  type: "select",
  position: "W",
  config: {},
  options: [option("o-s", "Small", "a"), option("o-l", "Large", "b")],
};

const properties = [status, size];

function task(id: string, position: string, values: TaskDTO["values"]): TaskDTO {
  return {
    id,
    number: 1,
    key: `USH-${id}`,
    title: id,
    description: "",
    position,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    archivedAt: null,
    values,
    checklistTotal: 0,
    checklistDone: 0,
    commentCount: 0,
    blockedBy: [],
    parts: null,
    parentId: null,
  };
}

const tasks: TaskDTO[] = [
  task("1", "a", { "p-status": "o-a", "p-size": "o-s" }),
  task("2", "b", { "p-status": "o-b", "p-size": "o-l" }),
  task("3", "c", { "p-status": "o-b", "p-size": "o-s" }),
  task("4", "d", { "p-status": "o-c", "p-size": "o-s" }),
  task("5", "e", { "p-status": "o-e", "p-size": "o-l" }),
  task("6", "f", { "p-status": "o-f", "p-size": "o-s" }),
  task("7", "g", { "p-status": null, "p-size": "o-s" }),
];

const data = {
  tasks,
  archived: [],
  properties,
  members: [],
  former: [],
  today: "2026-12-12",
  runs: [],
  project: { timeZone: "UTC" },
} as unknown as Pick<
  BoardData,
  "tasks" | "archived" | "properties" | "members" | "former" | "today" | "runs" | "project"
>;

const items = cardItems(defaultCardView(properties, status.id), properties);

function view(kind: ViewKind, rules: FilterRule[] = [], lens: FilterRule[] = []): ViewDTO {
  return {
    id: "v-1",
    name: "A view",
    kind,
    groupById: status.id,
    position: "V",
    isDefault: false,
    filters: { rules },
    lens: { rules: lens },
    sort: null,
    lensSort: null,
    lensWidths: {},
    lensBoardWidth: 272,
    startFolded: [],
    nested: false,
    cardView: null,
    dates: { startBy: null, endBy: null },
  } as unknown as ViewDTO;
}

/** What the view itself draws, through the rules the board draws with. */
function drawn(v: ViewDTO) {
  const visible = applyFilters(tasks, v.filters, properties, data.today, null, new Set(), "UTC");
  const columns = allowedColumns(
    buildColumns(status, sortByPosition(visible), [], []),
    v.filters,
    status,
    data.today,
    null,
  );
  return { visible, columns };
}

const small: FilterRule = { propertyId: size.id, op: "is", values: ["o-s"] };
const notShelved: FilterRule = { propertyId: status.id, op: "is_not", values: ["o-f"] };

describe("viewPane", () => {
  it("follows a property for exactly the grouped kinds", () => {
    for (const kind of VIEW_KINDS) {
      const pane = viewPane(view(kind), data, null, items);
      expect(pane.follows !== null).toBe(GROUPED_KINDS.includes(kind));
    }
  });

  it("follows nothing for a list or a timeline that stores a groupById", () => {
    for (const kind of ["list", "timeline"] as const) {
      const pane = viewPane(view(kind), data, null, items);
      expect(pane.follows).toBeNull();
      expect(pane.columns).toEqual([]);
      expect(pane.more).toBe(0);
    }
  });

  it("says Rows for a roadmap and Columns for a board", () => {
    expect(viewPane(view("roadmap"), data, null, items).follows).toEqual({
      label: "Rows",
      name: "Status",
    });
    expect(viewPane(view("board"), data, null, items).follows).toEqual({
      label: "Columns",
      name: "Status",
    });
  });

  it("draws a filtered board's columns and counts as the board does", () => {
    const v = view("board", [notShelved, small]);
    const { visible, columns } = drawn(v);
    const pane = viewPane(v, data, null, items);

    expect(columns.some((c) => c.id === "o-f")).toBe(false);
    expect(pane.columns.map((c) => [c.id, c.name, c.count])).toEqual(
      columns.slice(0, MINI_COLUMNS).map((c) => [c.id, c.name, c.tasks.length]),
    );
    expect(pane.more).toBe(Math.max(0, columns.length - MINI_COLUMNS));
    expect(pane.shown).toBe(visible.length);
    expect(pane.shown).toBe(4);
  });

  it("cuts the columns at MINI_COLUMNS and counts the rest", () => {
    const v = view("board");
    const { columns } = drawn(v);
    const pane = viewPane(v, data, null, items);

    expect(columns.length).toBeGreaterThan(MINI_COLUMNS);
    expect(pane.columns).toHaveLength(MINI_COLUMNS);
    expect(pane.more).toBe(columns.length - MINI_COLUMNS);
  });

  it("reads the view's own filters and never a lens", () => {
    const bare = viewPane(view("board", [small]), data, null, items);
    const lensed = viewPane(
      view("board", [small], [{ propertyId: status.id, op: "is", values: ["o-b"] }]),
      data,
      null,
      items,
    );

    expect(lensed.shown).toBe(bare.shown);
    expect(lensed.columns).toEqual(bare.columns);
    expect(lensed.more).toBe(bare.more);
    expect(lensed.shown).toBe(drawn(view("board", [small])).visible.length);
  });
});
