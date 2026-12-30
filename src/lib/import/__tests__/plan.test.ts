import { describe, expect, it } from "vitest";
import {
  alreadyOf,
  droppedSaid,
  looseName,
  optionNamed,
  planImport,
  previewOf,
  type ProjectShape,
} from "../plan";
import { fixture } from "./fixture";
import {
  MAX_CHECKLIST_ITEM,
  MAX_COMMENT,
  MAX_DESCRIPTION,
  MAX_OPTION_NAME,
  MAX_TITLE,
} from "../../limits";

/**
 * What the file becomes on this board.
 *
 * The plan is the whole of the mapping and it reads no database, so every
 * rule the design settled — a list is an option, a name that matches is
 * reused, a person is matched and never made, nothing twice — is asked here
 * rather than through a browser.
 */

const STATUS = "prop-status";
const LABELS = "prop-labels";
const DUE = "prop-due";
const ASSIGNEE = "prop-assignee";

/** A project of the shape a new one has, with Ada already a member. */
function board(over: Partial<ProjectShape> = {}): ProjectShape {
  return {
    properties: [
      {
        id: STATUS,
        name: "Status",
        type: "select",
        options: [
          { id: "opt-backlog", name: "Backlog" },
          { id: "opt-todo", name: "Todo" },
          { id: "opt-doing", name: "In Progress" },
        ],
      },
      {
        id: LABELS,
        name: "Labels",
        type: "multi_select",
        options: [{ id: "opt-bug", name: "bug" }],
      },
      { id: DUE, name: "Due", type: "date", options: [] },
      { id: ASSIGNEE, name: "Assignee", type: "person", options: [] },
    ],
    members: [{ id: "user-ada", name: "Ada Lovelace" }],
    groupPropertyId: STATUS,
    already: new Set<string>(),
    ...over,
  };
}

describe("planImport", () => {
  it("makes the lists options of the main view's grouping property", () => {
    const plan = planImport(fixture(), board());
    expect(plan.group).toEqual({ id: STATUS, name: "Status", making: false });
    expect(plan.lists.map((l) => l.name)).toEqual(["To do", "in progress", "Done"]);
  });

  it("takes an iteration the main view groups by, as it takes a select", () => {
    const sprint = { id: "prop-sprint", name: "Sprint", type: "iteration", options: [] };
    const shape = board();
    const plan = planImport(
      fixture(),
      board({ properties: [...shape.properties, sprint], groupPropertyId: sprint.id }),
    );
    expect(plan.group).toEqual({ id: sprint.id, name: "Sprint", making: false });
  });

  it("proposes an option whose name matches, ignoring case", () => {
    const plan = planImport(fixture(), board());
    const doing = plan.lists.find((l) => l.name === "in progress");
    expect(doing).toMatchObject({
      optionId: "opt-doing",
      optionName: "In Progress",
      making: false,
    });
  });

  it("adds an option for a list nothing matches", () => {
    const plan = planImport(fixture(), board());
    const done = plan.lists.find((l) => l.name === "Done");
    expect(done).toMatchObject({ optionId: null, making: true, cards: 1 });
  });

  it("proposes Todo for To do, as a name without spaces and hyphens", () => {
    const plan = planImport(fixture(), board());
    const todo = plan.lists.find((l) => l.name === "To do");
    expect(todo).toMatchObject({ optionId: "opt-todo", optionName: "Todo", making: false });
  });

  it("lets the owner point a list at an option the board already has", () => {
    const shape = board();
    const plan = planImport(fixture(), shape, {
      lists: { "5f2a1c9e4b3d2a0011ee0001": "opt-backlog" },
    });
    const todo = plan.lists.find((l) => l.name === "To do");
    expect(todo).toMatchObject({ optionId: "opt-backlog", optionName: "Backlog", making: false });
  });

  it("lets the owner add a column for a list that met one", () => {
    const plan = planImport(fixture(), board(), {
      lists: { "5f2a1c9e4b3d2a0011ee0001": null },
    });
    const todo = plan.lists.find((l) => l.name === "To do");
    expect(todo).toMatchObject({ optionId: null, optionName: "To do", making: true });
  });

  it("falls back to the proposal when the owner names an option that is gone", () => {
    const plan = planImport(fixture(), board(), {
      lists: { "5f2a1c9e4b3d2a0011ee0002": "opt-that-went" },
    });
    const doing = plan.lists.find((l) => l.name === "in progress");
    expect(doing?.optionId).toBe("opt-doing");
  });

  it("reuses a label of the same name and adds the other", () => {
    const plan = planImport(fixture(), board());
    expect(plan.labels.map((l) => [l.name, l.optionId])).toEqual([
      ["bug", "opt-bug"],
      ["Release", null],
    ]);
  });

  it("writes the cards in list order and leaves the archived ones out", () => {
    const plan = planImport(fixture(), board());
    expect(plan.tasks.map((t) => t.title)).toEqual([
      "Write the launch note",
      "Talk to the team",
      "Fix the sign-in loop",
      "Ship the changelog",
    ]);
    expect(plan.archived).toEqual({ inFile: 1, coming: false });
  });

  it("brings the archived cards in, archived, when the switch is on", () => {
    const plan = planImport(fixture(), board(), { archived: true });
    const old = plan.tasks.find((t) => t.title === "Old idea nobody took");
    expect(old?.archived).toBe(true);
    expect(plan.tasks).toHaveLength(5);
  });

  it("takes the date part of a due moment, in UTC", () => {
    const plan = planImport(fixture(), board());
    const task = plan.tasks.find((t) => t.title === "Ship the changelog");
    expect(task?.due).toBe("2026-03-04");
  });

  it("assigns the first member when somebody here has that name", () => {
    const plan = planImport(fixture(), board());
    const task = plan.tasks.find((t) => t.title === "Write the launch note");
    expect(task?.assigneeId).toBe("user-ada");
    expect(plan.people.matched).toEqual(["Ada Lovelace"]);
  });

  it("puts a name nobody here carries on the last line of the description", () => {
    const plan = planImport(fixture(), board());
    /* Grace is the first of the two members of this card and nobody here is
       called that, so the card carries her name instead of an assignee. */
    const task = plan.tasks.find((t) => t.title === "Fix the sign-in loop");
    expect(task?.assigneeId).toBeNull();
    expect(task?.description).toBe(
      "Two people are stuck on the second screen.\n\nAssigned on Trello to Grace Hopper.",
    );
    expect(plan.people.named).toEqual(["Grace Hopper"]);
  });

  it("keeps the checklist and names the list when a card had two", () => {
    const plan = planImport(fixture(), board());
    const task = plan.tasks.find((t) => t.title === "Ship the changelog");
    expect(task?.checklist).toEqual([
      { text: "Before: Draft it", done: true },
      { text: "Before: Read it back", done: false },
      { text: "After: Post it", done: false },
    ]);
  });

  it("writes a comment as the importer with its author named", () => {
    const plan = planImport(fixture(), board());
    const task = plan.tasks.find((t) => t.title === "Talk to the team");
    expect(task?.comments).toEqual([
      { body: "**Ada Lovelace** wrote on Trello:\n\nI will book the room." },
      { body: "**Grace Hopper** wrote on Trello:\n\nLet us do this after the release." },
    ]);
  });

  it("names the card it came from, so a second run can find it", () => {
    const plan = planImport(fixture(), board());
    expect(plan.tasks[0].sourceId).toBe("5f2a1c9e4b3d2a0011ff0001");
    expect(plan.tasks[0].sourceKey).toBe("bbbb0001");
  });

  it("makes the property it needs when the board has none of that name", () => {
    const plan = planImport(fixture(), board({ properties: [], groupPropertyId: null }));
    expect(plan.group).toEqual({ id: null, name: "Status", making: true });
    expect(plan.labelsProperty.making).toBe(true);
    expect(plan.dueProperty.making).toBe(true);
    expect(plan.assigneeProperty.making).toBe(true);
  });
});

describe("nothing twice", () => {
  it("makes nothing on a second reading of the same file", () => {
    const first = planImport(fixture(), board());
    const already = new Set(first.tasks.map((t) => t.sourceId));
    const second = planImport(fixture(), board({ already }));
    expect(second.tasks).toEqual([]);
    expect(second.already).toBe(4);
  });

  it("brings only the cards it has not taken", () => {
    const already = new Set(["5f2a1c9e4b3d2a0011ff0001"]);
    const plan = planImport(fixture(), board({ already }));
    expect(plan.tasks.map((t) => t.title)).not.toContain("Write the launch note");
    expect(plan.tasks).toHaveLength(3);
    expect(plan.already).toBe(1);
  });

  it("counts a card it already has against the list it came from", () => {
    const already = new Set(["5f2a1c9e4b3d2a0011ff0001"]);
    const plan = planImport(fixture(), board({ already }));
    expect(plan.lists.find((l) => l.name === "To do")?.cards).toBe(1);
  });
});

describe("what does not come", () => {
  it("says every kind the file carries, in numbers", () => {
    const said = droppedSaid(planImport(fixture(), board()));
    expect(said).toContain("1 attachment is left behind.");
    expect(said).toContain("1 custom field is left behind.");
    expect(said).toContain("1 start date is left behind.");
    expect(said).toContain("1 archived list is left behind, with its cards.");
    expect(said).toContain("1 card names a second person; only the first one comes.");
    expect(said.some((line) => line.includes("1 archived card stays behind"))).toBe(true);
  });

  it("stops saying the archived cards stay once the switch is on", () => {
    const said = droppedSaid(planImport(fixture(), board(), { archived: true }));
    expect(said.some((line) => line.includes("stays behind"))).toBe(false);
  });
});

describe("previewOf", () => {
  it("carries counts and never the cards", () => {
    const preview = previewOf(planImport(fixture(), board()));
    expect(preview.tasks).toEqual({ coming: 4, already: 0 });
    expect(preview.board).toBe("Launch board");
    expect(Object.keys(preview)).not.toContain("tasks.list");
    expect(JSON.stringify(preview)).not.toContain("Two people are stuck");
  });

  it("offers a chooser only for the labels a card wears", () => {
    const preview = previewOf(planImport(fixture(), board()));
    expect(preview.labels.every((label) => label.cards > 0)).toBe(true);
  });
});

/**
 * Two lists of one name.
 *
 * A Trello board may hold two lists called Done, and an option is a name on
 * this board: two columns called Done cannot be told apart on a card, in a
 * filter or by the next import. So they become one column, and the preview
 * says so before anybody presses the button.
 */
describe("names that meet", () => {
  const options = (...names: string[]) => names.map((name, at) => ({ id: `opt-${at}`, name }));
  const met = (names: string[], name: string) => optionNamed(options(...names), name)?.name ?? null;

  it("meets an option without case, spaces and hyphens", () => {
    for (const name of ["To Do", "to-do", "TODO", " to - do "]) {
      expect(met(["Backlog", "Todo"], name)).toBe("Todo");
    }
    expect(met(["In Progress"], "In-progress")).toBe("In Progress");
    expect(met(["In Progress"], "inprogress")).toBe("In Progress");
  });

  it("prefers the option with the same name", () => {
    expect(met(["Todo", "To Do"], "To Do")).toBe("To Do");
    expect(met(["Todo", "To Do"], "todo")).toBe("Todo");
    expect(met(["To Do", "Todo"], "TODO")).toBe("Todo");
  });

  it("keeps a space or a hyphen between two digits", () => {
    expect(met(["Release 11"], "Release 1-1")).toBeNull();
    expect(met(["Release 11"], "Release 1 1")).toBeNull();
    expect(met(["Release 1-1"], "release 1-1")).toBe("Release 1-1");
    expect(met(["Release 1"], "Release-1")).toBe("Release 1");
    expect(looseName("v1 - 2")).toBe("v1 - 2");
  });

  it("meets nothing with a name of only spaces and hyphens", () => {
    expect(looseName(" - ")).toBe("");
    expect(met(["--", " "], "-")).toBeNull();
    expect(met(["Todo"], "- -")).toBeNull();
  });

  it("is the same rule for labels and the options of other selects", () => {
    const shape = board();
    shape.properties[1].options.push({ id: "opt-release", name: "re-lease" });
    const plan = planImport(fixture(), shape);
    expect(plan.labels.find((l) => l.name === "Release")?.optionId).toBe("opt-release");
  });

  it("keeps two new lists apart that differ only in a space", () => {
    const two = {
      ...fixture(),
      lists: [
        { id: "list-a", name: "Ice box", pos: 1 },
        { id: "list-b", name: "Icebox", pos: 2 },
      ],
      cards: [{ ...fixture().cards[0], id: "card-a", listId: "list-a" }],
    };
    const plan = planImport(two, board());
    expect(plan.lists.map((l) => [l.name, l.making])).toEqual([
      ["Ice box", true],
      ["Icebox", true],
    ]);
    expect(droppedSaid(plan).some((line) => line.includes("one column"))).toBe(false);
  });
});

describe("two lists of one name", () => {
  const twins = {
    ...fixture(),
    lists: [
      { id: "list-a", name: "Done", pos: 1 },
      { id: "list-b", name: "done", pos: 2 },
    ],
    cards: [
      { ...fixture().cards[0], id: "card-a", listId: "list-a" },
      { ...fixture().cards[1], id: "card-b", listId: "list-b" },
    ],
  };

  it("keeps the two rows apart, each naming the list it came from", () => {
    const plan = planImport(twins, board());
    expect(plan.lists.map((l) => [l.sourceId, l.name, l.cards])).toEqual([
      ["list-a", "Done", 1],
      ["list-b", "done", 1],
    ]);
    expect(plan.lists.every((l) => l.making)).toBe(true);
  });

  it("says they become one column", () => {
    expect(droppedSaid(planImport(twins, board()))).toContain(
      "2 lists are called “Done”. They become one column.",
    );
  });

  it("says nothing when the two land on an option the board already has", () => {
    /* Agreeing about an old name is not sharing a new one: both point at the
       board's own option, which the rows already show. */
    const same = {
      ...twins,
      lists: [
        { ...twins.lists[0], name: "Todo" },
        { ...twins.lists[1], name: "todo" },
      ],
    };
    expect(droppedSaid(planImport(same, board())).some((line) => line.includes("one column"))).toBe(
      false,
    );
  });
});

describe("a card with no column", () => {
  it("comes in with the group property empty, and the preview counts it", () => {
    const file = fixture();
    const loose = file.cards.find((c) => c.name === "Talk to the team")!;
    const board2 = {
      ...file,
      cards: file.cards.map((c) => (c === loose ? { ...c, listId: null } : c)),
    };

    const plan = planImport(board2, board());
    const task = plan.tasks.find((t) => t.sourceId === loose.id)!;
    expect(task.listId).toBeNull();
    /* It is counted against no list, and the other cards still are. */
    expect(plan.lists.reduce((n, l) => n + l.cards, 0)).toBe(plan.tasks.length - 1);
    expect(previewOf(plan).columnless).toBe(1);
    expect(previewOf(planImport(file, board())).columnless).toBe(0);
  });
});

describe("what this board already took", () => {
  it("reads it per source, so an id of one source blocks no card of another", () => {
    const lines = [
      { data: { source: "trello", sourceId: "card-1" } },
      { data: { source: "other", sourceId: "card-2" } },
      { data: { importId: "the project line" } },
      { data: null },
    ];
    expect([...alreadyOf(lines, "trello")]).toEqual(["card-1"]);
    expect([...alreadyOf(lines, "other")]).toEqual(["card-2"]);
  });
});

describe("the source's own words", () => {
  it("come from the reader and not the plan", () => {
    const file = fixture();
    const source = {
      ...file.source,
      word: "elsewhere",
      name: "Elsewhere",
      untitled: "Untitled item",
      assigned: (who: string) => `Assigned elsewhere to ${who}.`,
      wrote: (author: string) => `${author} said elsewhere:`,
      leftBehind: () => ["Some things stay elsewhere."],
      closing: [],
    };
    const cards = file.cards.map((c, at) => (at === 0 ? { ...c, name: "" } : c));
    const plan = planImport({ ...file, source, cards }, board());
    expect(plan.tasks[0].title).toBe("Untitled item");
    const all = JSON.stringify(plan.tasks);
    expect(all).toContain("Assigned elsewhere to Grace Hopper.");
    expect(all).toContain("said elsewhere:");
    expect(all).not.toContain("Trello");
    expect(droppedSaid(plan)[0]).toBe("Some things stay elsewhere.");
    expect(droppedSaid(plan).join(" ")).not.toContain("Trello");
    expect(previewOf(plan).source).toBe("elsewhere");
  });
});

/* What an import writes is what the edit screens would save: a row the
   routes refuse is a row nobody can change afterwards. */
describe("the limits the routes hold", () => {
  const long = {
    ...fixture(),
    lists: [{ ...fixture().lists[0], name: "L".repeat(60) }],
    cards: [
      {
        ...fixture().cards[0],
        listId: fixture().lists[0].id,
        checklist: [{ text: "C".repeat(500), done: false }],
        comments: [
          { author: "Ada Lovelace", text: "W".repeat(25_000), at: "2026-03-01T10:00:00.000Z" },
        ],
      },
    ],
  };

  it("cuts a checklist item of 500 characters to the API's limit", () => {
    const [task] = planImport(long, board()).tasks;
    expect(task.checklist[0].text).toBe("C".repeat(MAX_CHECKLIST_ITEM));
  });

  it("cuts an option's name and a comment to the API's limits", () => {
    const plan = planImport(long, board());
    expect(plan.lists[0].name).toBe("L".repeat(MAX_OPTION_NAME));
    expect(plan.tasks[0].comments[0].body).toHaveLength(MAX_COMMENT);
    expect(MAX_COMMENT).toBe(20_000);
  });

  it("cuts a title and a comment before an emoji that sits across the limit", () => {
    const across = {
      ...long,
      cards: [
        {
          ...long.cards[0],
          name: `${"T".repeat(MAX_TITLE - 1)}😀 tail`,
          comments: [{ ...long.cards[0].comments[0], text: "x" }],
        },
      ],
    };
    const [task] = planImport(across, board()).tasks;
    expect(task.title).toBe("T".repeat(MAX_TITLE - 1));
    /* The comment's head is as long as the source's own words make it, so
       the emoji is put where the limit falls inside it. */
    const prefix = task.comments[0].body.slice(0, -1);
    const filler = "W".repeat(MAX_COMMENT - prefix.length - 1);
    const withEmoji = {
      ...across,
      cards: [
        {
          ...across.cards[0],
          comments: [{ ...across.cards[0].comments[0], text: `${filler}😀 tail` }],
        },
      ],
    };
    const cut = planImport(withEmoji, board()).tasks[0].comments[0].body;
    expect(cut).toBe(`${prefix}${filler}`);
    expect(cut).toHaveLength(MAX_COMMENT - 1);
  });

  it("says how many texts it cuts, and counts none in a file that fits", () => {
    const plan = planImport(long, board());
    expect(plan.cut).toBe(2);
    expect(previewOf(plan).dropped).toContain(
      "2 texts are longer than a task holds, and are cut to fit.",
    );
    expect(planImport(fixture(), board()).cut).toBe(0);
    expect(droppedSaid(planImport(fixture(), board())).join(" ")).not.toContain("cut to fit");
  });

  it("keeps the assigned line whole when the description is cut", () => {
    const grace = fixture().cards.find((c) => c.name === "Fix the sign-in loop")!;
    const plan = planImport(
      {
        ...fixture(),
        cards: [
          { ...grace, desc: "D".repeat(MAX_DESCRIPTION + 10), name: "T".repeat(MAX_TITLE + 1) },
        ],
      },
      board(),
    );
    const [task] = plan.tasks;
    expect(task.description).toHaveLength(MAX_DESCRIPTION);
    expect(task.description.endsWith("\n\nAssigned on Trello to Grace Hopper.")).toBe(true);
    expect(task.title).toBe("T".repeat(MAX_TITLE));
    expect(plan.cut).toBe(2);
  });

  it("matches a long name to the option it was cut to", () => {
    const shape = board();
    shape.properties[0].options.push({ id: "opt-long", name: "L".repeat(MAX_OPTION_NAME) });
    expect(planImport(long, shape).lists[0]).toMatchObject({
      optionId: "opt-long",
      making: false,
    });
  });
});
