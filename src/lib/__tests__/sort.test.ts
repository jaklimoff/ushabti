import { describe, expect, it } from "vitest";
import { cardItems, readCardView, type CardItem } from "../card-view";
import { buildColumns } from "../board";
import {
  canSort,
  nextSort,
  pressSort,
  readLensSort,
  readSort,
  sortLabel,
  sortTasks,
  sortWay,
  sortWayInline,
} from "../sort";
import type { MemberDTO, PropertyDTO, TaskDTO, ViewSort } from "../types";

const PRIORITY: PropertyDTO = {
  id: "p-prio",
  name: "Priority",
  type: "select",
  position: "V",
  config: {},
  options: [
    {
      id: "o-urgent",
      name: "Urgent",
      color: "#e0574d",
      icon: null,
      position: "V",
      startAt: null,
      targetAt: null,
      shippedAt: null,
      note: null,
    },
    {
      id: "o-high",
      name: "High",
      color: "#d1913a",
      icon: null,
      position: "k",
      startAt: null,
      targetAt: null,
      shippedAt: null,
      note: null,
    },
    {
      id: "o-low",
      name: "Low",
      color: "#8b8f98",
      icon: null,
      position: "s",
      startAt: null,
      targetAt: null,
      shippedAt: null,
      note: null,
    },
  ],
};

const LABELS: PropertyDTO = {
  id: "p-labels",
  name: "Labels",
  type: "multi_select",
  position: "k",
  config: {},
  options: [
    {
      id: "o-bug",
      name: "bug",
      color: "#e0574d",
      icon: null,
      position: "V",
      startAt: null,
      targetAt: null,
      shippedAt: null,
      note: null,
    },
    {
      id: "o-docs",
      name: "docs",
      color: "#7a8a2f",
      icon: null,
      position: "k",
      startAt: null,
      targetAt: null,
      shippedAt: null,
      note: null,
    },
  ],
};

const ASSIGNEE: PropertyDTO = {
  id: "p-who",
  name: "Assignee",
  type: "person",
  position: "s",
  config: {},
  options: [],
};

const POINTS: PropertyDTO = {
  id: "p-points",
  name: "Points",
  type: "number",
  position: "u",
  config: {},
  options: [],
};

const DUE: PropertyDTO = {
  id: "p-due",
  name: "Due",
  type: "date",
  position: "w",
  config: {},
  options: [],
};

const PROPERTIES = [PRIORITY, LABELS, ASSIGNEE, POINTS, DUE];

const MEMBERS: MemberDTO[] = [
  {
    id: "u-ada",
    name: "Ada",
    email: "a@x.io",
    color: "#6d5bd0",
    emoji: null,
    role: "owner",
    kind: "human",
    listeningAt: null,
  },
  {
    id: "u-zoe",
    name: "Zoe",
    email: "z@x.io",
    color: "#2f9e7a",
    emoji: null,
    role: "member",
    kind: "human",
    listeningAt: null,
  },
];

/** Every property on the card, so every one of them is a column of the list. */
const SAVED = {
  rows: Object.fromEntries(PROPERTIES.map((p) => [p.id, { place: "footerL", mode: "text" }])),
};

const ITEMS = cardItems(readCardView(SAVED, PROPERTIES, null), PROPERTIES);

function task(id: string, values: TaskDTO["values"] = {}, over: Partial<TaskDTO> = {}): TaskDTO {
  return {
    id,
    number: Number(id.replace(/\D/g, "")) || 1,
    key: `USH-${id}`,
    title: id,
    description: "",
    position: id,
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
    ...over,
  };
}

function order(tasks: TaskDTO[], columnId: string, direction: "asc" | "desc"): string[] {
  return sortTasks(tasks, { columnId, direction }, ITEMS, MEMBERS).map((t) => t.id);
}

describe("what a sort does to a list", () => {
  it("orders a select by its own option order, not by its words", () => {
    /* Options are ordered by hand and that order is the meaning: Urgent above
       Low, not alphabetically between High and Medium. */
    const tasks = [
      task("a", { "p-prio": "o-low" }),
      task("b", { "p-prio": "o-urgent" }),
      task("c", { "p-prio": "o-high" }),
    ];
    expect(order(tasks, "p-prio", "asc")).toEqual(["b", "c", "a"]);
    expect(order(tasks, "p-prio", "desc")).toEqual(["a", "c", "b"]);
  });

  it("orders a multi-select by its highest option", () => {
    /* The values arrive in whatever order somebody clicked them, so the first
       one would be no answer at all. */
    const tasks = [
      task("a", { "p-labels": ["o-docs"] }),
      task("b", { "p-labels": ["o-docs", "o-bug"] }),
    ];
    expect(order(tasks, "p-labels", "asc")).toEqual(["b", "a"]);
  });

  it("orders people by name and numbers by size", () => {
    const people = [task("a", { "p-who": "u-zoe" }), task("b", { "p-who": "u-ada" })];
    expect(order(people, "p-who", "asc")).toEqual(["b", "a"]);

    /* Words would put 10 before 9. A number is a number. */
    const numbers = [task("a", { "p-points": 9 }), task("b", { "p-points": 10 })];
    expect(order(numbers, "p-points", "asc")).toEqual(["a", "b"]);
  });

  it("orders dates by the day they name", () => {
    const tasks = [task("a", { "p-due": "2026-09-02" }), task("b", { "p-due": "2026-08-30" })];
    expect(order(tasks, "p-due", "asc")).toEqual(["b", "a"]);
  });

  it("keeps a task that holds nothing at the end, whichever way it runs", () => {
    /* Turning the order around asks a question about the tasks that have an
       answer. "Nothing yet" is not a small value, and a screen that opened on
       a page of blanks would be answering a question nobody asked. */
    const tasks = [
      task("a", {}),
      task("b", { "p-prio": "o-low" }),
      task("c", { "p-prio": "o-urgent" }),
    ];
    expect(order(tasks, "p-prio", "asc")).toEqual(["c", "b", "a"]);
    expect(order(tasks, "p-prio", "desc")).toEqual(["b", "c", "a"]);
  });

  it("falls back to the rank every view shares when two compare the same", () => {
    /* So a sorted list never shuffles under a person, and still agrees with
       the board underneath it. */
    const tasks = [
      task("c", { "p-prio": "o-high" }),
      task("a", { "p-prio": "o-high" }),
      task("b", { "p-prio": "o-high" }),
    ];
    expect(order(tasks, "p-prio", "asc")).toEqual(["a", "b", "c"]);
    expect(order(tasks, "p-prio", "desc")).toEqual(["a", "b", "c"]);
  });

  it("writes nothing, so the tasks it was given are untouched", () => {
    const tasks = [task("b", { "p-prio": "o-low" }), task("a", { "p-prio": "o-urgent" })];
    const before = tasks.map((t) => t.id);
    sortTasks(tasks, { columnId: "p-prio", direction: "asc" }, ITEMS, MEMBERS);
    expect(tasks.map((t) => t.id)).toEqual(before);
  });

  it("leaves the list alone when there is no sort, or none it can read", () => {
    const tasks = [task("b"), task("a")];
    expect(sortTasks(tasks, null, ITEMS, MEMBERS).map((t) => t.id)).toEqual(["b", "a"]);
    expect(order(tasks, "p-gone", "asc")).toEqual(["b", "a"]);
  });

  it("orders the parts a task has of its own", () => {
    const tasks = [
      task("b", {}, { title: "Beta", commentCount: 1, checklistTotal: 4, checklistDone: 1 }),
      task("a", {}, { title: "Alpha", commentCount: 9, checklistTotal: 4, checklistDone: 3 }),
    ];
    expect(order(tasks, "_title", "asc")).toEqual(["a", "b"]);
    expect(order(tasks, "_comments", "asc")).toEqual(["b", "a"]);
    /* How far along, not how many: three of four is further than one of four. */
    expect(order(tasks, "_checklist", "asc")).toEqual(["b", "a"]);
  });
});

describe("one press on a heading", () => {
  it("goes down, then up, then back to the order the board keeps", () => {
    /* The third press matters most: the shared rank is the only order a drag
       can write, so somebody who sorts has to be able to get back to it. */
    const first = nextSort(null, "p-prio");
    expect(first).toEqual({ columnId: "p-prio", direction: "asc" });
    const second = nextSort(first, "p-prio");
    expect(second).toEqual({ columnId: "p-prio", direction: "desc" });
    expect(nextSort(second, "p-prio")).toBeNull();
  });

  it("starts again on another column", () => {
    const current = { columnId: "p-prio", direction: "desc" as const };
    expect(nextSort(current, "p-due")).toEqual({ columnId: "p-due", direction: "asc" });
  });
});

describe("one press when the view has an order of its own", () => {
  const ofView = { columnId: "p-prio", direction: "asc" as const };

  it("writes my own order, which wins over the view's", () => {
    expect(pressSort(null, null, "p-due")).toEqual({ columnId: "p-due", direction: "asc" });
    expect(pressSort(ofView, ofView, "p-due")).toEqual({ columnId: "p-due", direction: "asc" });
    expect(pressSort(ofView, ofView, "p-prio")).toEqual({ columnId: "p-prio", direction: "desc" });
  });

  it("writes nothing of mine where mine would say what the view says", () => {
    const mine = { columnId: "p-prio", direction: "desc" as const };
    // Down to nothing of mine, and the screen is back on the view's order.
    expect(pressSort(mine, ofView, "p-prio")).toBeNull();
    const down = { columnId: "p-prio", direction: "desc" as const };
    expect(pressSort({ columnId: "p-prio", direction: "asc" }, down, "p-prio")).toBeNull();
  });

  it("turns the view's order around rather than doing nothing", () => {
    /* The view says largest first. The third press of a heading means "no
       order of mine", which would fall back to the same screen, so it turns. */
    const down = { columnId: "p-prio", direction: "desc" as const };
    expect(pressSort(down, down, "p-prio")).toEqual({ columnId: "p-prio", direction: "asc" });
  });

  it("goes back to the board's own order when the view has none", () => {
    const mine = { columnId: "p-prio", direction: "desc" as const };
    expect(pressSort(mine, null, "p-prio")).toBeNull();
  });
});

describe("reading a lens sort", () => {
  it("reads it from beside the rules, and drops one that names nothing", () => {
    const saved = { rules: [], sort: { columnId: "p-prio", direction: "desc" } };
    expect(readLensSort(saved, PROPERTIES)).toEqual({ columnId: "p-prio", direction: "desc" });
    expect(
      readLensSort({ rules: [], sort: { columnId: "p-gone", direction: "asc" } }, PROPERTIES),
    ).toBeNull();
    expect(readLensSort({ rules: [] }, PROPERTIES)).toBeNull();
    expect(readLensSort(undefined, PROPERTIES)).toBeNull();
  });
});

describe("reading a saved sort", () => {
  it("keeps one that names a column that is still there", () => {
    expect(readSort({ columnId: "p-prio", direction: "desc" }, PROPERTIES)).toEqual({
      columnId: "p-prio",
      direction: "desc",
    });
    expect(readSort({ columnId: "_key", direction: "asc" }, PROPERTIES)).toEqual({
      columnId: "_key",
      direction: "asc",
    });
  });

  it("throws away one that names nothing, exactly as a filter is read", () => {
    /* Nothing rewrites a view when the property its sort names is deleted, so
       an order nobody can see must never keep deciding what a list looks like. */
    expect(readSort({ columnId: "p-gone", direction: "asc" }, PROPERTIES)).toBeNull();
    expect(readSort({ columnId: "p-prio", direction: "sideways" }, PROPERTIES)).toBeNull();
    expect(readSort({ columnId: "_desc", direction: "asc" }, PROPERTIES)).toBeNull();
    expect(readSort(null, PROPERTIES)).toBeNull();
    expect(readSort("desc", PROPERTIES)).toBeNull();
  });
});

describe("the words for which way an order runs", () => {
  function ways(id: string): [string, string] {
    const item = ITEMS.find((i) => i.id === id);
    if (!item) throw new Error(`no column ${id}`);
    return [sortWay(item, "asc"), sortWay(item, "desc")];
  }

  it("says A→Z for words and people", () => {
    expect(ways("_title")).toEqual(["A→Z", "Z→A"]);
    expect(ways("p-who")).toEqual(["A→Z", "Z→A"]);
  });

  it("says earliest and latest for a date", () => {
    expect(ways("p-due")).toEqual(["Earliest first", "Latest first"]);
  });

  it("names the option order for a select, one or many", () => {
    expect(ways("p-prio")).toEqual(["Option order", "Reverse order"]);
    expect(ways("p-labels")).toEqual(["Option order", "Reverse order"]);
  });

  it("keeps smallest and largest for a number only", () => {
    expect(ways("p-points")).toEqual(["Smallest first", "Largest first"]);
    const others = ITEMS.filter((i) => i.id !== "p-points").flatMap((i) => [
      sortWay(i, "asc"),
      sortWay(i, "desc"),
    ]);
    expect(others).not.toContain("Smallest first");
    expect(others).not.toContain("Largest first");
  });

  it("drops the capital of a word inside a sentence, and only of a word", () => {
    const due = ITEMS.find((i) => i.id === "p-due")!;
    const title = ITEMS.find((i) => i.id === "_title")!;
    expect(sortWayInline(due, "desc")).toBe("latest first");
    expect(sortWayInline(title, "asc")).toBe("A→Z");
  });

  it("gives the chip the same words", () => {
    expect(sortLabel({ columnId: "p-due", direction: "asc" }, ITEMS)).toEqual({
      name: "Due",
      way: "earliest first",
    });
    expect(sortLabel({ columnId: "p-gone", direction: "asc" }, ITEMS)).toBeNull();
  });
});

describe("ordering by a checkbox", () => {
  /* A checkbox draws no empty state, so a box nobody ticked is a value and
     not an empty that goes last both ways. */
  const DONE: PropertyDTO = {
    id: "p-done",
    name: "Done",
    type: "checkbox",
    position: "z",
    config: {},
    options: [],
  };
  const withDone = [...PROPERTIES, DONE];
  const items = cardItems(readCardView(SAVED, withDone, null), withDone);
  const tasks = [task("a"), task("b", { "p-done": true }), task("c", { "p-done": false })];

  function byDone(direction: "asc" | "desc"): string[] {
    return sortTasks(tasks, { columnId: "p-done", direction }, items, MEMBERS).map((t) => t.id);
  }

  it("runs both ways, with an unticked box as a value", () => {
    expect(byDone("asc")).toEqual(["b", "a", "c"]);
    expect(byDone("desc")).toEqual(["a", "c", "b"]);
  });

  it("says Ticked first and Not ticked first", () => {
    const item = items.find((i) => i.id === "p-done")!;
    expect([sortWay(item, "asc"), sortWay(item, "desc")]).toEqual([
      "Ticked first",
      "Not ticked first",
    ]);
  });
});

describe("ordering by a property a task does not show", () => {
  /* Points shows only while Priority is Urgent. */
  const ruled = PROPERTIES.map((p) =>
    p.id === "p-points"
      ? { ...p, config: { when: { propertyId: "p-prio", optionIds: ["o-urgent"] } } }
      : p,
  );
  const items = cardItems(readCardView(SAVED, ruled, null), ruled);

  it("puts a task that hides it with the empties, both ways", () => {
    const tasks = [
      task("hidden", { "p-points": 1 }),
      task("big", { "p-prio": "o-urgent", "p-points": 8 }),
      task("small", { "p-prio": "o-urgent", "p-points": 2 }),
    ];
    const by = (direction: "asc" | "desc") =>
      sortTasks(tasks, { columnId: "p-points", direction }, items, MEMBERS).map((t) => t.id);
    expect(by("asc")).toEqual(["small", "big", "hidden"]);
    expect(by("desc")).toEqual(["big", "small", "hidden"]);
  });
});

describe("which headings can be pressed", () => {
  it("is every column a list draws, but the count of children and the parent", () => {
    const drawn = ITEMS.filter((i) => i.place !== "off" && i.id !== "_parts" && i.id !== "_parent");
    expect(drawn.every(canSort)).toBe(true);
  });
});

describe("what a sort does to a board", () => {
  /* A board has no comparator of its own. `buildColumns` pushes the tasks into
     the columns in the order it is given them, so one pass over the whole board
     is the order inside every column — which is the whole reason a board and a
     list can share this file. */
  const STATUS: PropertyDTO = {
    id: "p-status",
    name: "Status",
    type: "select",
    position: "A",
    config: {},
    options: [
      {
        id: "o-todo",
        name: "Todo",
        color: "#d1913a",
        icon: null,
        position: "V",
        startAt: null,
        targetAt: null,
        shippedAt: null,
        note: null,
      },
      {
        id: "o-doing",
        name: "Doing",
        color: "#3fb0c8",
        icon: null,
        position: "k",
        startAt: null,
        targetAt: null,
        shippedAt: null,
        note: null,
      },
    ],
  };

  const BOARD = [
    task("a", { "p-status": "o-todo", "p-prio": "o-low" }),
    task("b", { "p-status": "o-doing", "p-prio": "o-low" }),
    task("c", { "p-status": "o-todo", "p-prio": "o-urgent" }),
    task("d", { "p-status": "o-doing", "p-prio": "o-high" }),
    task("e", { "p-status": "o-todo" }),
  ];

  function columns(sort: ViewSort | null): [string, string[]][] {
    return buildColumns(STATUS, sortTasks(BOARD, sort, ITEMS, MEMBERS), MEMBERS).map((column) => [
      column.name,
      column.tasks.map((t) => t.id),
    ]);
  }

  it("orders every column in one pass over the whole board", () => {
    expect(columns({ columnId: "p-prio", direction: "asc" })).toEqual([
      ["Todo", ["c", "a", "e"]],
      ["Doing", ["d", "b"]],
    ]);
  });

  it("keeps a card that holds nothing at the end of its own column", () => {
    expect(columns({ columnId: "p-prio", direction: "desc" })).toEqual([
      ["Todo", ["a", "c", "e"]],
      ["Doing", ["b", "d"]],
    ]);
  });

  it("writes nothing, so the columns come back as they were", () => {
    expect(columns(null)).toEqual([
      ["Todo", ["a", "c", "e"]],
      ["Doing", ["b", "d"]],
    ]);
    expect(BOARD.map((t) => t.position)).toEqual(["a", "b", "c", "d", "e"]);
  });
});

describe("a sort by a Link property", () => {
  const PRS: PropertyDTO = {
    id: "p-prs",
    name: "Pull requests",
    type: "link",
    position: "z",
    config: {},
    options: [],
  };
  const WITH = [...PROPERTIES, PRS];
  const LINK_ITEMS = cardItems(
    readCardView({ rows: { "p-prs": { place: "footerL", mode: "text" } } }, WITH, null),
    WITH,
  );
  const by = (tasks: TaskDTO[], direction: "asc" | "desc") =>
    sortTasks(tasks, { columnId: "p-prs", direction }, LINK_ITEMS, MEMBERS).map((t) => t.id);

  it("uses the words of the first link, and puts empty last both ways", () => {
    const tasks = [
      task("a", { "p-prs": ["https://github.com/zeta/app/pull/1"] }),
      task("b", { "p-prs": [] }),
      task("c", {
        "p-prs": ["https://github.com/acme/shop/pull/9", "https://github.com/zeta/app/pull/2"],
      }),
      task("d"),
      task("e", { "p-prs": ["https://example.org/notes"] }),
    ];
    expect(by(tasks, "asc")).toEqual(["c", "e", "a", "b", "d"]);
    expect(by(tasks, "desc")).toEqual(["a", "e", "c", "b", "d"]);
  });

  it("names its order as words do", () => {
    const item = LINK_ITEMS.find((i) => i.id === "p-prs")!;
    expect(sortWay(item, "asc")).toBe("A→Z");
    expect(canSort(item)).toBe(true);
  });
});

describe("a Tasks property", () => {
  const DUP: PropertyDTO = {
    id: "p-dup",
    name: "Duplicate of",
    type: "relation",
    position: "z",
    config: {},
    options: [],
  };

  it("is no order yet, and a saved one naming it is thrown away", () => {
    const item: CardItem = {
      id: "p-dup",
      name: "Duplicate of",
      kind: "tasks",
      place: "footerL",
      mode: "text",
      property: DUP,
      color: "#6b7280",
      builtin: false,
      fixed: false,
    };
    expect(canSort(item)).toBe(false);
    expect(readSort({ columnId: "p-dup", direction: "asc" }, [...PROPERTIES, DUP])).toBeNull();
  });
});

describe("the count of children", () => {
  it("is no order, because a sort by it is not part of this release", () => {
    const item = cardItems(readCardView(null, PROPERTIES, null), PROPERTIES).find(
      (i) => i.id === "_parts",
    )!;
    expect(canSort(item)).toBe(false);
    expect(readSort({ columnId: "_parts", direction: "asc" }, PROPERTIES)).toBeNull();
  });
});
