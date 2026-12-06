import { describe, expect, it } from "vitest";
import { DATE_WINDOWS } from "../day";
import { roadmapRows } from "../roadmap";
import {
  AGENT_WAITING_KEY,
  AGENT_WAITING_PROPERTY,
  allowedColumns,
  applyFilters,
  BLOCKED_KEY,
  CREATED_KEY,
  BLOCKED_PROPERTY,
  filterProperties,
  asksAbout,
  clashOf,
  clashSaid,
  CURRENT_KEY,
  currentOption,
  describeRule,
  groupsAnew,
  hasAnswer,
  matches,
  OPS_FOR_TYPE,
  ME_KEY,
  PARENT_KEY,
  mergeFilters,
  offersCurrent,
  readFilters,
  seedNote,
  seedValues,
  startsOnCurrent,
  takesCards,
  waitingTasks,
  UPDATED_KEY,
} from "../filters";
import {
  NO_VALUE_KEY,
  type FilterRule,
  type MemberDTO,
  type PropertyDTO,
  type RunStatus,
  type TaskDTO,
} from "../types";

const status: PropertyDTO = {
  id: "p-status",
  name: "Status",
  type: "select",
  position: "V",
  config: {},
  options: [
    {
      id: "o-todo",
      name: "Todo",
      color: "#9aa0aa",
      icon: null,
      position: "V",
      startAt: null,
      targetAt: null,
      shippedAt: null,
      note: null,
    },
    {
      id: "o-done",
      name: "Done",
      color: "#4f8a5b",
      icon: null,
      position: "k",
      startAt: null,
      targetAt: null,
      shippedAt: null,
      note: null,
    },
  ],
};

const labels: PropertyDTO = {
  id: "p-labels",
  name: "Labels",
  type: "multi_select",
  position: "W",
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
      id: "o-ux",
      name: "ux",
      color: "#c2557a",
      icon: null,
      position: "k",
      startAt: null,
      targetAt: null,
      shippedAt: null,
      note: null,
    },
  ],
};

const assignee: PropertyDTO = {
  id: "p-assignee",
  name: "Assignee",
  type: "person",
  position: "X",
  config: {},
  options: [],
};

const due: PropertyDTO = {
  id: "p-due",
  name: "Due",
  type: "date",
  position: "Y",
  config: {},
  options: [],
};

const estimate: PropertyDTO = {
  id: "p-estimate",
  name: "Estimate",
  type: "number",
  position: "Z",
  config: {},
  options: [],
};

const notes: PropertyDTO = {
  id: "p-notes",
  name: "Notes",
  type: "text",
  position: "a",
  config: {},
  options: [],
};

const blocked: PropertyDTO = {
  id: "p-blocked",
  name: "Blocked",
  type: "checkbox",
  position: "b",
  config: {},
  options: [],
};

const properties = [status, labels, assignee, due, estimate, notes, blocked];

/*
 * The day the board was read on. It is handed to every rule rather than
 * looked up, so these tests answer the same thing in every zone and on every
 * day — which is the whole point of `today` being an argument.
 *
 * 2026-09-21 is a Monday.
 */
const TODAY = "2026-09-21";
/** No open run waits anywhere, which is what every rule about a property sees. */
const NONE: ReadonlySet<string> = new Set();

const members: MemberDTO[] = [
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
    id: "u-bot",
    name: "Scribe",
    email: null,
    color: "#2f9e7a",
    emoji: null,
    role: "member",
    kind: "agent",
    listeningAt: null,
  },
];

function task(id: string, values: TaskDTO["values"] = {}, blockedBy: string[] = []): TaskDTO {
  return {
    id,
    number: 1,
    key: `USH-${id}`,
    title: id,
    description: "",
    position: "V",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    archivedAt: null,
    values,
    checklistTotal: 0,
    checklistDone: 0,
    commentCount: 0,
    blockedBy,
    parts: null,
    parentId: null,
  };
}

function keep(rule: FilterRule, values: TaskDTO["values"], property: PropertyDTO) {
  return matches(task("t", values), rule, property, TODAY, null, NONE, "UTC");
}

describe("a select rule", () => {
  const rule: FilterRule = { propertyId: status.id, op: "is", values: ["o-todo"] };

  it("keeps a task whose option was named", () => {
    expect(keep(rule, { "p-status": "o-todo" }, status)).toBe(true);
  });

  it("drops a task with another option", () => {
    expect(keep(rule, { "p-status": "o-done" }, status)).toBe(false);
  });

  it("drops a task with no value", () => {
    expect(keep(rule, {}, status)).toBe(false);
  });

  it("keeps a task with no value when the rule names Empty", () => {
    const empty: FilterRule = { propertyId: status.id, op: "is", values: [NO_VALUE_KEY] };
    expect(keep(empty, {}, status)).toBe(true);
    expect(keep(empty, { "p-status": null }, status)).toBe(true);
    expect(keep(empty, { "p-status": "" }, status)).toBe(true);
    expect(keep(empty, { "p-status": "o-todo" }, status)).toBe(false);
  });

  it("turns around for is not", () => {
    const not: FilterRule = { propertyId: status.id, op: "is_not", values: ["o-todo"] };
    expect(keep(not, { "p-status": "o-todo" }, status)).toBe(false);
    expect(keep(not, { "p-status": "o-done" }, status)).toBe(true);
    // A task with nothing in it is not Todo, so it stays.
    expect(keep(not, {}, status)).toBe(true);
  });

  it("asks nothing when no option is chosen", () => {
    const none: FilterRule = { propertyId: status.id, op: "is", values: [] };
    expect(keep(none, { "p-status": "o-done" }, status)).toBe(true);
  });

  it("keeps a task that holds any one of several options", () => {
    const either: FilterRule = { propertyId: status.id, op: "is", values: ["o-todo", "o-done"] };
    expect(keep(either, { "p-status": "o-done" }, status)).toBe(true);
  });
});

describe("a multi-select rule", () => {
  it("keeps a task that carries one of the named options", () => {
    const rule: FilterRule = { propertyId: labels.id, op: "is", values: ["o-bug"] };
    expect(keep(rule, { "p-labels": ["o-ux", "o-bug"] }, labels)).toBe(true);
    expect(keep(rule, { "p-labels": ["o-ux"] }, labels)).toBe(false);
  });

  it("treats an empty list as no value", () => {
    const empty: FilterRule = { propertyId: labels.id, op: "is", values: [NO_VALUE_KEY] };
    expect(keep(empty, { "p-labels": [] }, labels)).toBe(true);
    expect(keep(empty, {}, labels)).toBe(true);
    expect(keep(empty, { "p-labels": ["o-bug"] }, labels)).toBe(false);
  });

  it("drops every task that carries the option, for is not", () => {
    const not: FilterRule = { propertyId: labels.id, op: "is_not", values: ["o-bug"] };
    expect(keep(not, { "p-labels": ["o-bug", "o-ux"] }, labels)).toBe(false);
    expect(keep(not, { "p-labels": ["o-ux"] }, labels)).toBe(true);
  });
});

describe("a person rule", () => {
  it("names a member, an agent or nobody", () => {
    const mine: FilterRule = { propertyId: assignee.id, op: "is", values: ["u-ada"] };
    expect(keep(mine, { "p-assignee": "u-ada" }, assignee)).toBe(true);
    expect(keep(mine, { "p-assignee": "u-bot" }, assignee)).toBe(false);

    const nobody: FilterRule = { propertyId: assignee.id, op: "is", values: [NO_VALUE_KEY] };
    expect(keep(nobody, {}, assignee)).toBe(true);
  });
});

describe("a checkbox rule", () => {
  it("reads off as a value, not as empty", () => {
    const off: FilterRule = { propertyId: blocked.id, op: "is", values: ["false"] };
    expect(keep(off, {}, blocked)).toBe(true);
    expect(keep(off, { "p-blocked": false }, blocked)).toBe(true);
    expect(keep(off, { "p-blocked": true }, blocked)).toBe(false);

    const on: FilterRule = { propertyId: blocked.id, op: "is", values: ["true"] };
    expect(keep(on, { "p-blocked": true }, blocked)).toBe(true);
    expect(keep(on, {}, blocked)).toBe(false);
  });
});

describe("a text rule", () => {
  it("does not care about case", () => {
    const rule: FilterRule = { propertyId: notes.id, op: "contains", text: "SHIP" };
    expect(keep(rule, { "p-notes": "ready to ship" }, notes)).toBe(true);
    expect(keep(rule, { "p-notes": "on hold" }, notes)).toBe(false);
  });

  it("drops a task with nothing written, and keeps it for does not contain", () => {
    const has: FilterRule = { propertyId: notes.id, op: "contains", text: "ship" };
    const hasnt: FilterRule = { propertyId: notes.id, op: "not_contains", text: "ship" };
    expect(keep(has, {}, notes)).toBe(false);
    expect(keep(hasnt, {}, notes)).toBe(true);
  });

  it("asks nothing while the box is still empty", () => {
    const blank: FilterRule = { propertyId: notes.id, op: "contains", text: "  " };
    expect(keep(blank, { "p-notes": "anything" }, notes)).toBe(true);
  });
});

describe("a number rule", () => {
  it("compares", () => {
    const over: FilterRule = { propertyId: estimate.id, op: "gt", text: "3" };
    expect(keep(over, { "p-estimate": 5 }, estimate)).toBe(true);
    expect(keep(over, { "p-estimate": 3 }, estimate)).toBe(false);
    expect(keep(over, {}, estimate)).toBe(false);

    const exact: FilterRule = { propertyId: estimate.id, op: "eq", text: "3" };
    expect(keep(exact, { "p-estimate": 3 }, estimate)).toBe(true);

    const under: FilterRule = { propertyId: estimate.id, op: "lt", text: "3" };
    expect(keep(under, { "p-estimate": 2 }, estimate)).toBe(true);
  });

  it("asks nothing when the box holds no number", () => {
    const junk: FilterRule = { propertyId: estimate.id, op: "gt", text: "soon" };
    expect(keep(junk, { "p-estimate": 1 }, estimate)).toBe(true);
  });
});

describe("a date rule", () => {
  it("reads the text order, which is the date order", () => {
    const before: FilterRule = { propertyId: due.id, op: "before", text: "2026-09-01" };
    expect(keep(before, { "p-due": "2026-08-31" }, due)).toBe(true);
    expect(keep(before, { "p-due": "2026-09-01" }, due)).toBe(false);
    expect(keep(before, { "p-due": "2026-12-01" }, due)).toBe(false);

    const after: FilterRule = { propertyId: due.id, op: "after", text: "2026-09-01" };
    expect(keep(after, { "p-due": "2026-09-02" }, due)).toBe(true);

    const on: FilterRule = { propertyId: due.id, op: "on", text: "2026-09-01" };
    expect(keep(on, { "p-due": "2026-09-01" }, due)).toBe(true);
  });

  it("drops a task with no date", () => {
    const before: FilterRule = { propertyId: due.id, op: "before", text: "2026-09-01" };
    expect(keep(before, {}, due)).toBe(false);
  });
});

/*
 * A relative rule names a window of days instead of one day, and the window
 * is worked out from the day the board was read on. TODAY is a Monday, so
 * "this week" runs to the Sunday after it.
 */
describe("a date rule that names a window", () => {
  const within = (word: string): FilterRule => ({ propertyId: due.id, op: "within", text: word });

  it("keeps the days each word covers", () => {
    expect(keep(within("today"), { "p-due": "2026-09-21" }, due)).toBe(true);
    expect(keep(within("today"), { "p-due": "2026-09-22" }, due)).toBe(false);

    expect(keep(within("tomorrow"), { "p-due": "2026-09-22" }, due)).toBe(true);
    expect(keep(within("tomorrow"), { "p-due": "2026-09-21" }, due)).toBe(false);

    expect(keep(within("this_week"), { "p-due": "2026-09-27" }, due)).toBe(true);
    expect(keep(within("this_week"), { "p-due": "2026-09-28" }, due)).toBe(false);
    expect(keep(within("this_week"), { "p-due": "2026-09-20" }, due)).toBe(false);

    expect(keep(within("next_week"), { "p-due": "2026-09-28" }, due)).toBe(true);
    expect(keep(within("next_week"), { "p-due": "2026-10-04" }, due)).toBe(true);
    expect(keep(within("next_week"), { "p-due": "2026-10-05" }, due)).toBe(false);

    expect(keep(within("last_7"), { "p-due": "2026-09-15" }, due)).toBe(true);
    expect(keep(within("last_7"), { "p-due": "2026-09-14" }, due)).toBe(false);
    expect(keep(within("last_30"), { "p-due": "2026-08-23" }, due)).toBe(true);
    expect(keep(within("last_30"), { "p-due": "2026-08-22" }, due)).toBe(false);

    expect(keep(within("next_7"), { "p-due": "2026-09-27" }, due)).toBe(true);
    expect(keep(within("next_7"), { "p-due": "2026-09-28" }, due)).toBe(false);
    expect(keep(within("next_30"), { "p-due": "2026-10-20" }, due)).toBe(true);
    expect(keep(within("next_30"), { "p-due": "2026-10-21" }, due)).toBe(false);
  });

  /* Overdue is before today and nothing else: the board cannot know what
     done means, so it does not guess at it. */
  it("calls a task overdue when its day has passed, whatever it holds", () => {
    expect(keep(within("overdue"), { "p-due": "2026-09-20" }, due)).toBe(true);
    expect(keep(within("overdue"), { "p-due": "2026-09-21" }, due)).toBe(false);
    expect(keep(within("overdue"), { "p-due": "2026-09-22" }, due)).toBe(false);
  });

  it("drops a task with no date, as every other date rule does", () => {
    for (const word of DATE_WINDOWS) expect(keep(within(word), {}, due)).toBe(false);
  });

  /* An unreadable rule passes everything, exactly as an empty box does. */
  it("hides nothing when the word means nothing here", () => {
    expect(keep(within("this_quarter"), { "p-due": "2026-01-01" }, due)).toBe(true);
  });
});

describe("empty and not empty", () => {
  it("work on every type that can be empty", () => {
    const empty: FilterRule = { propertyId: due.id, op: "empty" };
    expect(keep(empty, {}, due)).toBe(true);
    expect(keep(empty, { "p-due": "2026-09-01" }, due)).toBe(false);

    const filled: FilterRule = { propertyId: due.id, op: "not_empty" };
    expect(keep(filled, { "p-due": "2026-09-01" }, due)).toBe(true);
  });

  it("never call a checkbox empty", () => {
    const empty: FilterRule = { propertyId: blocked.id, op: "empty" };
    expect(keep(empty, {}, blocked)).toBe(false);
  });
});

describe("every rule has to pass", () => {
  const tasks = [
    task("a", { "p-status": "o-todo", "p-labels": ["o-bug"] }),
    task("b", { "p-status": "o-todo", "p-labels": ["o-ux"] }),
    task("c", { "p-status": "o-done", "p-labels": ["o-bug"] }),
  ];

  it("narrows with each one", () => {
    const one = applyFilters(
      tasks,
      { rules: [{ propertyId: status.id, op: "is", values: ["o-todo"] }] },
      properties,
      TODAY,
      null,
      NONE,
      "UTC",
    );
    expect(one.map((t) => t.id)).toEqual(["a", "b"]);

    const two = applyFilters(
      tasks,
      {
        rules: [
          { propertyId: status.id, op: "is", values: ["o-todo"] },
          { propertyId: labels.id, op: "is", values: ["o-bug"] },
        ],
      },
      properties,
      TODAY,
      null,
      NONE,
      "UTC",
    );
    expect(two.map((t) => t.id)).toEqual(["a"]);
  });

  it("hands back the same list when there is no rule", () => {
    expect(applyFilters(tasks, { rules: [] }, properties, TODAY, null, NONE, "UTC")).toBe(tasks);
  });

  it("ignores a rule whose property has gone", () => {
    const gone = applyFilters(
      tasks,
      { rules: [{ propertyId: "p-vanished", op: "is", values: ["x"] }] },
      properties,
      TODAY,
      null,
      NONE,
      "UTC",
    );
    expect(gone).toHaveLength(3);
  });
});

describe("reading what was saved", () => {
  it("keeps a rule that still makes sense", () => {
    const read = readFilters(
      { rules: [{ propertyId: status.id, op: "is", values: ["o-todo"] }] },
      properties,
    );
    expect(read.rules).toEqual([{ propertyId: status.id, op: "is", values: ["o-todo"] }]);
  });

  it("throws away a rule whose property was deleted", () => {
    const read = readFilters(
      { rules: [{ propertyId: "p-vanished", op: "is", values: ["o-todo"] }] },
      properties,
    );
    expect(read.rules).toEqual([]);
  });

  it("throws away an option that was deleted, and the rule with the last of them", () => {
    const partly = readFilters(
      { rules: [{ propertyId: status.id, op: "is", values: ["o-todo", "o-gone"] }] },
      properties,
    );
    expect(partly.rules[0].values).toEqual(["o-todo"]);

    const wholly = readFilters(
      { rules: [{ propertyId: status.id, op: "is", values: ["o-gone"] }] },
      properties,
    );
    expect(wholly.rules).toEqual([]);
  });

  it("keeps a person rule whose member has left, because the tasks are still there", () => {
    const read = readFilters(
      {
        rules: [
          { propertyId: assignee.id, op: "is", values: ["00000000-0000-4000-8000-00000000dead"] },
        ],
      },
      properties,
    );
    expect(read.rules).toHaveLength(1);
  });

  it("throws away an operator the property cannot answer", () => {
    const read = readFilters(
      { rules: [{ propertyId: status.id, op: "contains", text: "todo" }] },
      properties,
    );
    expect(read.rules).toEqual([]);
  });

  it("survives anything at all", () => {
    expect(readFilters(null, properties).rules).toEqual([]);
    expect(readFilters({}, properties).rules).toEqual([]);
    expect(readFilters({ rules: "no" }, properties).rules).toEqual([]);
    expect(readFilters({ rules: [null, 7, "x"] }, properties).rules).toEqual([]);
    expect(readFilters({ rules: [{ propertyId: status.id }] }, properties).rules).toEqual([]);
  });

  /*
   * A question with no answer is not a rule. The panel holds that state while
   * somebody is choosing; nothing that reaches the view may still be in it.
   */
  it("drops a rule with no answer", () => {
    expect(
      readFilters({ rules: [{ propertyId: notes.id, op: "contains", text: "" }] }, properties)
        .rules,
    ).toEqual([]);
    expect(
      readFilters({ rules: [{ propertyId: notes.id, op: "contains", text: "  " }] }, properties)
        .rules,
    ).toEqual([]);
    expect(
      readFilters({ rules: [{ propertyId: status.id, op: "is", values: [] }] }, properties).rules,
    ).toEqual([]);
  });

  it("keeps a bare operator, which is its own answer", () => {
    expect(readFilters({ rules: [{ propertyId: due.id, op: "empty" }] }, properties).rules).toEqual(
      [{ propertyId: due.id, op: "empty" }],
    );
  });

  /*
   * The words a window is made of are a closed list, so a word from a version
   * that knew more is thrown away here, on every read, exactly as a deleted
   * option is. Nothing rewrites a view when the list changes.
   */
  it("keeps a window it knows and throws away a word it does not", () => {
    expect(
      readFilters({ rules: [{ propertyId: due.id, op: "within", text: "this_week" }] }, properties)
        .rules,
    ).toEqual([{ propertyId: due.id, op: "within", text: "this_week" }]);

    for (const word of ["this_quarter", "", "  ", 7, null]) {
      expect(
        readFilters({ rules: [{ propertyId: due.id, op: "within", text: word }] }, properties)
          .rules,
      ).toEqual([]);
    }
  });

  it("refuses a window on a property that is not a date", () => {
    expect(
      readFilters(
        { rules: [{ propertyId: notes.id, op: "within", text: "this_week" }] },
        properties,
      ).rules,
    ).toEqual([]);
  });

  it("refuses text that is not text, and cuts text that is too long", () => {
    expect(
      readFilters({ rules: [{ propertyId: notes.id, op: "contains", text: 7 }] }, properties).rules,
    ).toEqual([]);
    expect(
      readFilters(
        { rules: [{ propertyId: notes.id, op: "contains", text: "x".repeat(500) }] },
        properties,
      ).rules[0].text,
    ).toHaveLength(200);
  });
});

describe("saying what a rule asks", () => {
  it("names the property, the operator and the values", () => {
    expect(
      describeRule({ propertyId: status.id, op: "is", values: ["o-todo"] }, status, members),
    ).toBe("Status is Todo");
    expect(
      describeRule({ propertyId: assignee.id, op: "is_not", values: ["u-ada"] }, assignee, members),
    ).toBe("Assignee is not Ada");
    expect(describeRule({ propertyId: due.id, op: "empty" }, due, members)).toBe("Due is empty");
    expect(
      describeRule({ propertyId: due.id, op: "before", text: "2026-09-01" }, due, members),
    ).toBe("Due is before 2026-09-01");
  });

  /* The chip says the window in the words a person uses, and leaves
     "Overdue" to speak for itself: "Due is overdue" says it twice. */
  it("says the property and the window, and lets Overdue speak for itself", () => {
    expect(describeRule({ propertyId: due.id, op: "within", text: "today" }, due, members)).toBe(
      "Due today",
    );
    expect(
      describeRule({ propertyId: due.id, op: "within", text: "this_week" }, due, members),
    ).toBe("Due this week");
    expect(describeRule({ propertyId: due.id, op: "within", text: "next_7" }, due, members)).toBe(
      "Due in the next 7 days",
    );
    expect(describeRule({ propertyId: due.id, op: "within", text: "overdue" }, due, members)).toBe(
      "Overdue",
    );
  });

  it("counts the rest once a rule names more than two", () => {
    const many = { propertyId: status.id, op: "is" as const, values: ["o-todo", "o-done", "o-x"] };
    expect(describeRule(many, status, members)).toBe("Status is Todo, Done +1");
  });

  /*
   * The chip speaks the language the column headers already speak. A person
   * who has read the board has then already read the filter.
   */
  it("says what the column header says, and does not say it twice", () => {
    expect(
      describeRule({ propertyId: status.id, op: "is", values: [NO_VALUE_KEY] }, status, members),
    ).toBe("No status");
    expect(
      describeRule(
        { propertyId: assignee.id, op: "is", values: [NO_VALUE_KEY] },
        assignee,
        members,
      ),
    ).toBe("Unassigned");
    expect(
      describeRule({ propertyId: blocked.id, op: "is", values: ["true"] }, blocked, members),
    ).toBe("Blocked");
    expect(
      describeRule({ propertyId: blocked.id, op: "is", values: ["false"] }, blocked, members),
    ).toBe("Not blocked");
  });

  it("keeps the property in front once a rule names more than one thing", () => {
    expect(
      describeRule(
        { propertyId: status.id, op: "is", values: ["o-todo", NO_VALUE_KEY] },
        status,
        members,
      ),
    ).toBe("Status is Todo, No status");
  });
});

describe("a task added to a filtered board", () => {
  it("is born with what the filter asks for", () => {
    const seed = seedValues(
      {
        rules: [
          { propertyId: assignee.id, op: "is", values: ["u-ada"] },
          { propertyId: labels.id, op: "is", values: ["o-bug"] },
          { propertyId: blocked.id, op: "is", values: ["true"] },
        ],
      },
      properties,
      status.id,
      null,
      TODAY,
      members,
    );
    expect(seed).toEqual({
      "p-assignee": "u-ada",
      "p-labels": ["o-bug"],
      "p-blocked": true,
    });
  });

  it("leaves alone what it cannot answer without guessing", () => {
    const seed = seedValues(
      {
        rules: [
          // Two answers, so no answer.
          { propertyId: status.id, op: "is", values: ["o-todo", "o-done"] },
          // "Not Low" is every other value.
          { propertyId: labels.id, op: "is_not", values: ["o-bug"] },
          // "Nothing" is what a task holds anyway.
          { propertyId: assignee.id, op: "is", values: [NO_VALUE_KEY] },
          // A date is not a set.
          { propertyId: due.id, op: "before", text: "2026-09-01" },
        ],
      },
      properties,
      null,
      null,
      TODAY,
    );
    expect(seed).toEqual({});
  });

  it("never answers for the grouping property, which the column decides", () => {
    const rules = [{ propertyId: status.id, op: "is" as const, values: ["o-todo"] }];
    expect(seedValues({ rules }, properties, status.id, null, TODAY)).toEqual({});
    /*
     * A list has no columns, so nothing else decides it and the filter has to
     * answer for it too. This is the whole difference between the two callers,
     * and without it a row added to a filtered list is written and hidden in
     * the same breath.
     */
    expect(seedValues({ rules }, properties, null, null, TODAY)).toEqual({ "p-status": "o-todo" });
  });

  /*
   * Which day inside "this week" a new task means is a guess, and this
   * function never guesses. So the row is written with no date and the filter
   * hides it — the cost "Priority is High or Urgent" already carries.
   */
  it("leaves a relative date rule alone, because it cannot answer it", () => {
    const rules = [{ propertyId: due.id, op: "within" as const, text: "this_week" }];
    expect(seedValues({ rules }, properties, null, null, TODAY)).toEqual({});
    expect(seedValues({ rules }, properties, status.id, null, TODAY)).toEqual({});
  });

  it("says out loud what it is about to write", () => {
    const seed = { "p-assignee": "u-ada", "p-labels": ["o-bug"] };
    expect(seedNote(seed, properties, members)).toBe("sets Assignee Ada, Labels bug");
    expect(seedNote({}, properties, members)).toBe("");
  });

  /*
   * A copied view, or one that names somebody who left, names a user who is
   * not a member. The server refuses such a value, so the composer must not
   * send it: the task is made without it.
   */
  it("hands a new task to nobody who is not a member", () => {
    const rules = [{ propertyId: assignee.id, op: "is" as const, values: ["u-stranger"] }];
    expect(seedValues({ rules }, properties, null, null, TODAY, members)).toEqual({});
    expect(seedValues({ rules }, properties, null, null, TODAY)).toEqual({});
  });

  /* A ticked checkbox's word is its name, so the note says it once. */
  it("names a checkbox once", () => {
    expect(seedNote({ "p-blocked": true }, properties, members)).toBe("sets Blocked");
    expect(seedNote({ "p-blocked": false }, properties, members)).toBe("sets Not blocked");
  });
});

describe("the columns a filtered board keeps", () => {
  const columns = [
    { id: "o-todo", value: "o-todo" as const },
    { id: "o-done", value: "o-done" as const },
    { id: "none", value: null },
  ];

  it("keeps them all when no rule names the grouping property", () => {
    const filters = { rules: [{ propertyId: labels.id, op: "is" as const, values: ["o-bug"] }] };
    expect(allowedColumns(columns, filters, status, TODAY, null)).toHaveLength(3);
  });

  it("drops the columns a card could not live in", () => {
    const filters = { rules: [{ propertyId: status.id, op: "is" as const, values: ["o-todo"] }] };
    expect(allowedColumns(columns, filters, status, TODAY, null).map((c) => c.id)).toEqual([
      "o-todo",
    ]);
  });

  it("keeps the no-value column when the rule names Empty", () => {
    const filters = {
      rules: [{ propertyId: status.id, op: "is" as const, values: ["o-todo", NO_VALUE_KEY] }],
    };
    expect(allowedColumns(columns, filters, status, TODAY, null).map((c) => c.id)).toEqual([
      "o-todo",
      "none",
    ]);
  });

  it("drops only the named column for is not", () => {
    const filters = {
      rules: [{ propertyId: status.id, op: "is_not" as const, values: ["o-done"] }],
    };
    expect(allowedColumns(columns, filters, status, TODAY, null).map((c) => c.id)).toEqual([
      "o-todo",
      "none",
    ]);
  });

  it("keeps the empty column for a shipped sprint, whose cards live in it", () => {
    const sprint: PropertyDTO = {
      ...status,
      type: "iteration",
      options: status.options.map((o) =>
        o.id === "o-todo" ? { ...o, targetAt: "2026-09-01", shippedAt: "2026-09-02" } : o,
      ),
    };
    const open = columns.filter((c) => c.id !== "o-todo");
    const filters = { rules: [{ propertyId: status.id, op: "is" as const, values: ["o-todo"] }] };
    expect(allowedColumns(open, filters, sprint, TODAY, null).map((c) => c.id)).toEqual(["none"]);
    /* A dated select draws its shipped column, so nothing changes for it. */
    expect(allowedColumns(columns, filters, status, TODAY, null).map((c) => c.id)).toEqual([
      "o-todo",
    ]);
  });

  it("keeps them all when the board groups by nothing", () => {
    const filters = { rules: [{ propertyId: status.id, op: "is" as const, values: ["o-todo"] }] };
    expect(allowedColumns(columns, filters, null, TODAY, null)).toHaveLength(3);
  });
});

describe("a column that takes a card", () => {
  const none = { value: null };
  const todo = { value: "o-todo" };
  const sprint: PropertyDTO = {
    ...status,
    type: "iteration",
    options: status.options.map((o) =>
      o.id === "o-todo" ? { ...o, targetAt: "2026-09-01", shippedAt: "2026-09-02" } : o,
    ),
  };

  it("takes every card with no rule on the grouping property", () => {
    const filters = { rules: [{ propertyId: labels.id, op: "is" as const, values: ["o-bug"] }] };
    expect(takesCards(none, filters, sprint, TODAY, null)).toBe(true);
    expect(takesCards(none, { rules: [] }, sprint, TODAY, null)).toBe(true);
  });

  /* The empty column stays for the shipped sprint's cards, but a card written
     into it gets no value and fails the rule. */
  it("refuses the empty column under a rule that no value fails", () => {
    const filters = { rules: [{ propertyId: status.id, op: "is" as const, values: ["o-todo"] }] };
    expect(allowedColumns([none], filters, sprint, TODAY, null)).toHaveLength(1);
    expect(takesCards(none, filters, sprint, TODAY, null)).toBe(false);
  });

  it("takes the empty column when the rule names Empty", () => {
    const filters = {
      rules: [{ propertyId: status.id, op: "is" as const, values: ["o-todo", NO_VALUE_KEY] }],
    };
    expect(takesCards(none, filters, sprint, TODAY, null)).toBe(true);
  });

  it("takes a column whose own value passes", () => {
    const filters = { rules: [{ propertyId: status.id, op: "is" as const, values: ["o-todo"] }] };
    expect(takesCards(todo, filters, status, TODAY, null)).toBe(true);
  });

  it("takes every card when the board groups by nothing", () => {
    const filters = { rules: [{ propertyId: status.id, op: "is" as const, values: ["o-todo"] }] };
    expect(takesCards(none, filters, null, TODAY, null)).toBe(true);
  });
});

describe("a question with an answer", () => {
  it("needs a value, or some text, or an operator that is its own answer", () => {
    expect(hasAnswer({ propertyId: status.id, op: "is", values: [] })).toBe(false);
    expect(hasAnswer({ propertyId: status.id, op: "is", values: ["o-todo"] })).toBe(true);
    expect(hasAnswer({ propertyId: notes.id, op: "contains", text: "" })).toBe(false);
    expect(hasAnswer({ propertyId: notes.id, op: "contains", text: "  " })).toBe(false);
    expect(hasAnswer({ propertyId: notes.id, op: "contains", text: "ship" })).toBe(true);
    expect(hasAnswer({ propertyId: due.id, op: "empty" })).toBe(true);
  });

  /* A wordless "is within" is a question, so nothing is written and no chip
     is drawn until somebody picks a window. `hasAnswer` needs no case for it:
     a window is read off `text` like a date. */
  it("needs a window before a relative rule means anything", () => {
    expect(hasAnswer({ propertyId: due.id, op: "within", text: "" })).toBe(false);
    expect(hasAnswer({ propertyId: due.id, op: "within" })).toBe(false);
    expect(hasAnswer({ propertyId: due.id, op: "within", text: "this_week" })).toBe(true);
  });

  it("counts zero, which is a number somebody meant", () => {
    expect(hasAnswer({ propertyId: estimate.id, op: "eq", text: "0" })).toBe(true);
    expect(
      matches(
        task("a", { "p-estimate": 0 }),
        { propertyId: estimate.id, op: "eq", text: "0" },
        estimate,
        TODAY,
        null,
        NONE,
        "UTC",
      ),
    ).toBe(true);
  });
});

/* ------------------------------------------------------------------ */
/* The view's rules and mine                                           */
/* ------------------------------------------------------------------ */

describe("a view's rules and one person's", () => {
  const ofView: FilterRule = { propertyId: labels.id, op: "is", values: ["o-bug"] };
  const mine: FilterRule = { propertyId: status.id, op: "is", values: ["o-todo"] };

  it("puts the view's first and mine after, because that is how the strip reads", () => {
    expect(mergeFilters({ rules: [ofView] }, { rules: [mine] }).rules).toEqual([ofView, mine]);
  });

  it("answers one set when the other is empty", () => {
    expect(mergeFilters({ rules: [ofView] }, { rules: [] }).rules).toEqual([ofView]);
    expect(mergeFilters({ rules: [] }, { rules: [mine] }).rules).toEqual([mine]);
    expect(mergeFilters({ rules: [] }, { rules: [] }).rules).toEqual([]);
  });

  /* This is the whole rule of the feature: mine narrows, and can never widen. */
  it("narrows and never widens", () => {
    const tasks = [
      task("a", { "p-status": "o-todo", "p-labels": ["o-bug"] }),
      task("b", { "p-status": "o-done", "p-labels": ["o-bug"] }),
      task("c", { "p-status": "o-todo", "p-labels": ["o-ux"] }),
    ];

    const shared = applyFilters(tasks, { rules: [ofView] }, properties, TODAY, null, NONE, "UTC");
    expect(shared.map((t) => t.id)).toEqual(["a", "b"]);

    const both = applyFilters(
      tasks,
      mergeFilters({ rules: [ofView] }, { rules: [mine] }),
      properties,
      TODAY,
      null,
      NONE,
      "UTC",
    );
    expect(both.map((t) => t.id)).toEqual(["a"]);

    // Adding a rule of my own can only take cards away from what the view shows.
    const ids = new Set(shared.map((t) => t.id));
    expect(both.every((t) => ids.has(t.id))).toBe(true);
  });

  it("drops a column when either set names the grouping property", () => {
    const columns = [
      { id: "c1", value: "o-todo" },
      { id: "c2", value: "o-done" },
    ];
    const byView = allowedColumns(
      columns,
      mergeFilters({ rules: [mine] }, { rules: [] }),
      status,
      TODAY,
      null,
    );
    const byMine = allowedColumns(
      columns,
      mergeFilters({ rules: [] }, { rules: [mine] }),
      status,
      TODAY,
      null,
    );
    expect(byView.map((c) => c.id)).toEqual(["c1"]);
    expect(byMine.map((c) => c.id)).toEqual(["c1"]);
  });

  /* Otherwise my own lens hides the card I just made, and nothing says why. */
  it("seeds a task for both sets", () => {
    const seed = seedValues(
      mergeFilters({ rules: [ofView] }, { rules: [mine] }),
      properties,
      null,
      null,
      TODAY,
    );
    expect(seed).toEqual({ "p-labels": ["o-bug"], "p-status": "o-todo" });
  });

  /*
   * A lens is saved once and read for months, so it outlives the option it
   * names exactly as a view's rule does. Both sets go through the same reading.
   */
  it("is read afresh on both sets", () => {
    // Each set holds one rule that can still be read and one that cannot: an
    // option that was deleted, and a property that was.
    const savedView = {
      rules: [
        { propertyId: labels.id, op: "is", values: ["o-bug"] },
        { propertyId: status.id, op: "is", values: ["o-gone"] },
      ],
    };
    const savedLens = {
      rules: [
        { propertyId: "p-gone", op: "is", values: ["o-x"] },
        { propertyId: status.id, op: "is", values: ["o-todo"] },
      ],
    };

    const merged = mergeFilters(
      readFilters(savedView, properties),
      readFilters(savedLens, properties),
    );

    // What is left is one rule from each set, the view's first — and no rule
    // that nobody can see is still hiding cards.
    expect(merged.rules).toEqual([
      { propertyId: labels.id, op: "is", values: ["o-bug"] },
      { propertyId: status.id, op: "is", values: ["o-todo"] },
    ]);
  });
});

/* ------------------------------------------------------------------ */
/* Two rules about one property                                        */
/* ------------------------------------------------------------------ */

describe("a rule of mine about a property the view already filters", () => {
  const ofView: FilterRule = { propertyId: status.id, op: "is", values: ["o-todo"] };

  it("says when a set already asks about a property", () => {
    expect(asksAbout({ rules: [ofView] }, status.id)).toBe(true);
    expect(asksAbout({ rules: [ofView] }, labels.id)).toBe(false);
    expect(asksAbout({ rules: [] }, status.id)).toBe(false);
  });

  /* The trap the guard exists for: two chips, an empty board, no reason. */
  it("names the property both sets speak about", () => {
    const mine: FilterRule = { propertyId: status.id, op: "is", values: ["o-done"] };
    expect(clashOf({ rules: [ofView] }, { rules: [mine] }, properties)).toBe(status);
  });

  it("finds nothing when the two sets speak about different properties", () => {
    const mine: FilterRule = { propertyId: labels.id, op: "is", values: ["o-bug"] };
    expect(clashOf({ rules: [ofView] }, { rules: [mine] }, properties)).toBeNull();
    expect(clashOf({ rules: [ofView] }, { rules: [] }, properties)).toBeNull();
    expect(clashOf({ rules: [] }, { rules: [mine] }, properties)).toBeNull();
  });

  /* A person who reads two chips cannot tell a pair that narrows from a pair
     that can never both pass, so the property is what counts. */
  it("counts the property and not the operator", () => {
    const mine: FilterRule = { propertyId: status.id, op: "is_not", values: ["o-done"] };
    expect(clashOf({ rules: [ofView] }, { rules: [mine] }, properties)).toBe(status);

    const before: FilterRule = { propertyId: due.id, op: "before", text: "2026-06-01" };
    const after: FilterRule = { propertyId: due.id, op: "after", text: "2026-03-01" };
    expect(clashOf({ rules: [before] }, { rules: [after] }, properties)).toBe(due);
  });

  /* A window is a rule about the same property, so it is counted with the
     rest and `clashOf` needs no case of its own for it. */
  it("counts a window like any other rule about that property", () => {
    const mine: FilterRule = { propertyId: due.id, op: "within", text: "this_week" };
    const dated: FilterRule = { propertyId: due.id, op: "before", text: "2026-06-01" };
    expect(clashOf({ rules: [dated] }, { rules: [mine] }, properties)).toBe(due);
    expect(clashOf({ rules: [mine] }, { rules: [dated] }, properties)).toBe(due);
    expect(clashOf({ rules: [ofView] }, { rules: [mine] }, properties)).toBeNull();
  });

  /*
   * What both doors do, and in this order: read each set afresh, then ask.
   * The lens route asks it on the way in and the promote route on the way out,
   * so neither can hold a different idea of what a clash is.
   */
  it("is what a door asks, after reading both sets afresh", () => {
    const savedView = { rules: [{ propertyId: status.id, op: "is", values: ["o-todo"] }] };
    const savedLens = { rules: [{ propertyId: status.id, op: "is_not", values: ["o-done"] }] };

    const clash = clashOf(
      readFilters(savedView, properties),
      readFilters(savedLens, properties),
      properties,
    );
    expect(clash).toBe(status);
    expect(clash ? clashSaid(clash) : "").toBe(
      "The view already filters Status. Remove it for everyone first.",
    );
  });

  /*
   * It answers null for a property it cannot name, and both doors read their
   * sets afresh first, so a rule about a deleted property never reaches it:
   * `readFilters` has already thrown that rule away.
   */
  it("finds nothing when the property is gone", () => {
    const gone: FilterRule = { propertyId: "p-gone", op: "is", values: ["o-x"] };
    expect(clashOf({ rules: [gone] }, { rules: [gone] }, properties)).toBeNull();
  });

  it("is never asked about a deleted property, because a door reads first", () => {
    const savedView = { rules: [{ propertyId: "p-gone", op: "is", values: ["o-x"] }] };
    const savedLens = { rules: [{ propertyId: "p-gone", op: "is", values: ["o-y"] }] };

    const ofView = readFilters(savedView, properties);
    const mine = readFilters(savedLens, properties);
    // Both sets are empty by the time the guard sees them, so there is no
    // property to fail open about.
    expect(ofView.rules).toEqual([]);
    expect(mine.rules).toEqual([]);
    expect(clashOf(ofView, mine, properties)).toBeNull();
  });

  /* One sentence, said the same way by the panel and by the promote route. */
  it("says the property by name and where the way out is", () => {
    expect(clashSaid(status)).toBe(
      "The view already filters Status. Remove it for everyone first.",
    );
  });
});

/* ------------------------------------------------------------------ */
/* The one rule that is not about a property                           */
/* ------------------------------------------------------------------ */

describe("the blocked rule", () => {
  const blocked: FilterRule = { propertyId: BLOCKED_KEY, op: "is", values: ["true"] };
  const free: FilterRule = { propertyId: BLOCKED_KEY, op: "is", values: ["false"] };

  it("is offered beside the properties and is not one of them", () => {
    const askable = filterProperties([status]);
    expect(askable.map((p) => p.id)).toEqual([
      "p-status",
      BLOCKED_KEY,
      AGENT_WAITING_KEY,
      PARENT_KEY,
      CREATED_KEY,
      UPDATED_KEY,
    ]);
    expect(BLOCKED_PROPERTY.type).toBe("checkbox");
  });

  it("offers a Tasks property", () => {
    const dup: PropertyDTO = { ...status, id: "p-dup", type: "relation", options: [] };
    expect(filterProperties([status, dup]).map((p) => p.id)).toContain("p-dup");
  });

  it("keeps a task that waits on another", () => {
    expect(
      matches(task("t", {}, ["USH-2"]), blocked, BLOCKED_PROPERTY, TODAY, null, NONE, "UTC"),
    ).toBe(true);
    expect(matches(task("t", {}, []), blocked, BLOCKED_PROPERTY, TODAY, null, NONE, "UTC")).toBe(
      false,
    );
  });

  it("keeps a task that waits on nothing", () => {
    expect(matches(task("t", {}, []), free, BLOCKED_PROPERTY, TODAY, null, NONE, "UTC")).toBe(true);
    expect(
      matches(task("t", {}, ["USH-2"]), free, BLOCKED_PROPERTY, TODAY, null, NONE, "UTC"),
    ).toBe(false);
  });

  it("hides the cards it names, with only the project's properties passed in", () => {
    const tasks = [task("a", {}, ["USH-2"]), task("b")];
    expect(
      applyFilters(tasks, { rules: [blocked] }, [status], TODAY, null, NONE, "UTC").map(
        (t) => t.id,
      ),
    ).toEqual(["a"]);
  });

  /* The word cannot be deleted, so the rule always survives the read that
     throws away a rule about a property that is gone. */
  it("survives readFilters when no property is named", () => {
    const read = readFilters({ rules: [blocked] }, []);
    expect(read.rules).toEqual([blocked]);
  });

  it("is still thrown away when it holds no answer", () => {
    const read = readFilters({ rules: [{ propertyId: BLOCKED_KEY, op: "is", values: [] }] }, []);
    expect(read.rules).toEqual([]);
  });

  it("is never seeded onto a new task", () => {
    expect(seedValues({ rules: [blocked] }, [status], null, null, TODAY)).toEqual({});
  });

  it("reads as a checkbox on the chip", () => {
    expect(describeRule(blocked, BLOCKED_PROPERTY, members)).toBe("Blocked");
    expect(describeRule(free, BLOCKED_PROPERTY, members)).toBe("Not blocked");
  });

  it("clashes with itself across the two sets", () => {
    const clash = clashOf({ rules: [blocked] }, { rules: [free] }, [status]);
    expect(clash?.name).toBe("Blocked");
  });
});

describe("the agent waiting rule", () => {
  const waits: FilterRule = { propertyId: AGENT_WAITING_KEY, op: "is", values: ["true"] };
  const moving: FilterRule = { propertyId: AGENT_WAITING_KEY, op: "is", values: ["false"] };
  const run = (taskId: string, status: RunStatus) => ({ taskId, status });

  it("is offered beside Blocked and reads as a checkbox", () => {
    expect(filterProperties([]).map((p) => p.name)).toEqual([
      "Blocked",
      "Agent waiting",
      "Parent",
      "Created",
      "Updated",
    ]);
    expect(AGENT_WAITING_PROPERTY.type).toBe("checkbox");
  });

  /* A hand-over gave the task away and asks nobody anything, so only the one
     word counts, and not every open run that stopped on purpose. */
  it("counts only a run that asked a person something", () => {
    const runs = [
      run("a", "waiting"),
      run("b", "handed_over"),
      run("c", "running"),
      run("d", "paused"),
    ];
    expect([...waitingTasks(runs)]).toEqual(["a"]);
  });

  it("keeps the tasks whose open run waits, and nothing else", () => {
    const tasks = [task("a"), task("b"), task("c")];
    const waiting = waitingTasks([run("a", "waiting"), run("b", "running")]);
    const ids = (rule: FilterRule) =>
      applyFilters(tasks, { rules: [rule] }, [status], TODAY, null, waiting, "UTC").map(
        (t) => t.id,
      );
    expect(ids(waits)).toEqual(["a"]);
    expect(ids(moving)).toEqual(["b", "c"]);
  });

  /* An answer wakes the agent, the agent puts the run back to running, and
     the next board read carries that. Nothing else has to let go of the card. */
  it("lets a task go the moment its run moves on", () => {
    const one = [task("a")];
    const before = waitingTasks([run("a", "waiting")]);
    const after = waitingTasks([run("a", "running")]);
    expect(
      applyFilters(one, { rules: [waits] }, [status], TODAY, null, before, "UTC"),
    ).toHaveLength(1);
    expect(applyFilters(one, { rules: [waits] }, [status], TODAY, null, after, "UTC")).toHaveLength(
      0,
    );
  });

  it("survives readFilters, is never seeded, and reads on the chip", () => {
    expect(readFilters({ rules: [waits] }, []).rules).toEqual([waits]);
    expect(seedValues({ rules: [waits] }, [status], null, null, TODAY)).toEqual({});
    expect(describeRule(waits, AGENT_WAITING_PROPERTY, members)).toBe("Agent waiting");
    expect(describeRule(moving, AGENT_WAITING_PROPERTY, members)).toBe("No agent waiting");
  });

  it("clashes with itself across the two sets, and not with Blocked", () => {
    expect(clashOf({ rules: [waits] }, { rules: [moving] }, [status])?.name).toBe("Agent waiting");
    const blocked: FilterRule = { propertyId: BLOCKED_KEY, op: "is", values: ["true"] };
    expect(clashOf({ rules: [blocked] }, { rules: [waits] }, [status])).toBeNull();
  });
});

describe("a person rule that says Me", () => {
  const me: FilterRule = { propertyId: assignee.id, op: "is", values: [ME_KEY] };
  const tasks = [
    task("a", { "p-assignee": "u-ada" }),
    task("b", { "p-assignee": "u-bot" }),
    task("c", {}),
  ];

  /* Holds "a shared view with Assignee is Me shows each viewer their own",
     which was a test of `e2e/collaboration.spec.ts`. */
  it("means whoever reads the view, so one shared rule is each viewer's own", () => {
    const ids = (viewer: string | null) =>
      applyFilters(tasks, { rules: [me] }, properties, TODAY, viewer, NONE, "UTC").map((t) => t.id);
    expect(ids("u-ada")).toEqual(["a"]);
    expect(ids("u-bot")).toEqual(["b"]);
  });

  it("matches nobody when there is nobody to read it as", () => {
    expect(applyFilters(tasks, { rules: [me] }, properties, TODAY, null, NONE, "UTC")).toEqual([]);
  });

  it("sits beside a person and beside nothing yet", () => {
    const rule: FilterRule = { ...me, values: [ME_KEY, NO_VALUE_KEY] };
    expect(
      applyFilters(tasks, { rules: [rule] }, properties, TODAY, "u-bot", NONE, "UTC").map(
        (t) => t.id,
      ),
    ).toEqual(["b", "c"]);
    const not: FilterRule = { ...me, op: "is_not" };
    expect(
      applyFilters(tasks, { rules: [not] }, properties, TODAY, "u-ada", NONE, "UTC").map(
        (t) => t.id,
      ),
    ).toEqual(["b", "c"]);
  });

  it("is kept on the stored rule and never rewritten to an id", () => {
    const read = readFilters({ rules: [me] }, properties);
    expect(read.rules).toEqual([me]);
    expect(hasAnswer(me)).toBe(true);
  });

  it("is not a value any other type can hold", () => {
    const odd = { propertyId: status.id, op: "is", values: [ME_KEY, "o-todo"] };
    expect(readFilters({ rules: [odd] }, properties).rules[0].values).toEqual(["o-todo"]);
  });

  it("puts the viewer on a task added under it", () => {
    expect(seedValues({ rules: [me] }, properties, null, "u-bot", TODAY)).toEqual({
      "p-assignee": "u-bot",
    });
    expect(seedValues({ rules: [me] }, properties, null, null, TODAY)).toEqual({});
    expect(seedValues({ rules: [me] }, properties, assignee.id, "u-bot", TODAY)).toEqual({});
  });

  it("keeps only the viewer's column on a board grouped by that person", () => {
    const columns = [
      { id: "u-ada", value: "u-ada" },
      { id: "u-bot", value: "u-bot" },
      { id: "none", value: null },
    ];
    const kept = allowedColumns(columns, { rules: [me] }, assignee, TODAY, "u-ada");
    expect(kept.map((c) => c.id)).toEqual(["u-ada"]);
  });

  it("reads as Me on the chip", () => {
    expect(describeRule(me, assignee, members)).toBe("Assignee is Me");
    expect(describeRule({ ...me, values: [ME_KEY, "u-ada"] }, assignee, members)).toBe(
      "Assignee is Me, Ada",
    );
  });

  it("clashes with a view rule about the same person property", () => {
    const ofView: FilterRule = { propertyId: assignee.id, op: "is", values: ["u-ada"] };
    expect(clashOf({ rules: [ofView] }, { rules: [me] }, properties)).toBe(assignee);
  });
});

describe("a Link rule", () => {
  const prs: PropertyDTO = {
    id: "p-prs",
    name: "Pull requests",
    type: "link",
    position: "c",
    config: {},
    options: [],
  };
  const value = {
    "p-prs": ["https://github.com/acme/shop/pull/12", "https://example.org/Design"],
  };

  it("offers contains, does not contain, is empty and is not empty", () => {
    expect(OPS_FOR_TYPE.link).toEqual(["contains", "not_contains", "empty", "not_empty"]);
  });

  it("contains finds a match in any link of the list", () => {
    const rule = (text: string): FilterRule => ({ propertyId: prs.id, op: "contains", text });
    expect(keep(rule("acme/shop"), value, prs)).toBe(true);
    expect(keep(rule("design"), value, prs)).toBe(true);
    expect(keep(rule("gitlab"), value, prs)).toBe(false);
    expect(keep(rule("acme"), { "p-prs": [] }, prs)).toBe(false);
  });

  it("does not contain keeps a task only when no link holds the words", () => {
    const rule: FilterRule = { propertyId: prs.id, op: "not_contains", text: "design" };
    expect(keep(rule, value, prs)).toBe(false);
    expect(keep(rule, { "p-prs": ["https://github.com/acme/shop/pull/1"] }, prs)).toBe(true);
    expect(keep(rule, {}, prs)).toBe(true);
  });

  it("calls an empty list empty", () => {
    const empty: FilterRule = { propertyId: prs.id, op: "empty" };
    expect(keep(empty, { "p-prs": [] }, prs)).toBe(true);
    expect(keep(empty, {}, prs)).toBe(true);
    expect(keep(empty, value, prs)).toBe(false);
    expect(keep({ propertyId: prs.id, op: "not_empty" }, value, prs)).toBe(true);
  });
});

describe("a Tasks rule", () => {
  const dup: PropertyDTO = {
    id: "p-dup",
    name: "Duplicate of",
    type: "relation",
    position: "c",
    config: {},
    options: [],
  };
  const named = [task("a"), task("b")];
  const is = (...values: string[]): FilterRule => ({ propertyId: dup.id, op: "is", values });
  const isNot = (...values: string[]): FilterRule => ({ propertyId: dup.id, op: "is_not", values });

  it("offers is, is not, is empty and is not empty", () => {
    expect(OPS_FOR_TYPE.relation).toEqual(["is", "is_not", "empty", "not_empty"]);
  });

  it("is keeps a task whose value names any of the picked tasks", () => {
    expect(keep(is("a"), { "p-dup": ["a"] }, dup)).toBe(true);
    expect(keep(is("a", "b"), { "p-dup": ["c", "b"] }, dup)).toBe(true);
    expect(keep(is("a"), { "p-dup": ["b"] }, dup)).toBe(false);
    expect(keep(is("a"), { "p-dup": [] }, dup)).toBe(false);
    expect(keep(is("a"), {}, dup)).toBe(false);
  });

  it("is not keeps a task that names none of them, an empty one included", () => {
    expect(keep(isNot("a"), { "p-dup": ["a", "b"] }, dup)).toBe(false);
    expect(keep(isNot("a"), { "p-dup": ["b"] }, dup)).toBe(true);
    expect(keep(isNot("a"), { "p-dup": [] }, dup)).toBe(true);
    expect(keep(isNot("a"), {}, dup)).toBe(true);
  });

  it("is empty keeps a task that points at nothing, and is not empty the rest", () => {
    const empty: FilterRule = { propertyId: dup.id, op: "empty" };
    const full: FilterRule = { propertyId: dup.id, op: "not_empty" };
    expect(keep(empty, {}, dup)).toBe(true);
    expect(keep(empty, { "p-dup": [] }, dup)).toBe(true);
    expect(keep(empty, { "p-dup": ["a"] }, dup)).toBe(false);
    expect(keep(full, { "p-dup": ["a"] }, dup)).toBe(true);
    expect(keep(full, {}, dup)).toBe(false);
  });

  it("narrows a board as stated", () => {
    const tasks = [task("x", { "p-dup": ["a"] }), task("y", {}), task("z", { "p-dup": ["b"] })];
    const ids = (rule: FilterRule) =>
      applyFilters(tasks, { rules: [rule] }, [dup], TODAY, null, NONE, "UTC").map((t) => t.id);
    expect(ids(is("a"))).toEqual(["x"]);
    expect(ids(isNot("a"))).toEqual(["y", "z"]);
    expect(ids({ propertyId: dup.id, op: "empty" })).toEqual(["y"]);
    expect(ids({ propertyId: dup.id, op: "not_empty" })).toEqual(["x", "z"]);
  });

  it("keeps a task id it cannot check, as it keeps a member who left", () => {
    const gone = "00000000-0000-4000-8000-00000000dead";
    const a = "00000000-0000-4000-8000-00000000000a";
    const raw = { rules: [{ propertyId: dup.id, op: "is", values: [gone, a] }] };
    expect(readFilters(raw, [dup]).rules).toEqual([is(gone, a)]);
  });

  it("names the tasks by key, and a deleted one as a deleted task", () => {
    expect(describeRule(is("a", "b"), dup, members, [], named)).toBe(
      "Duplicate of is USH-a, USH-b",
    );
    expect(describeRule(isNot("gone", "a"), dup, members, [], named)).toBe(
      "Duplicate of is not a deleted task, USH-a",
    );
    expect(describeRule({ propertyId: dup.id, op: "empty" }, dup, members)).toBe(
      "Duplicate of is empty",
    );
  });

  it("seeds a task added under is with one task, and says so", () => {
    const seed = seedValues({ rules: [is("a")] }, [dup], null, null, TODAY, [], named);
    expect(seed).toEqual({ "p-dup": ["a"] });
    expect(seedNote(seed, [dup], members, {}, named)).toBe("sets Duplicate of USH-a");
  });

  it("seeds nothing for two tasks, for is not, or for a deleted task", () => {
    expect(seedValues({ rules: [is("a", "b")] }, [dup], null, null, TODAY, [], named)).toEqual({});
    expect(seedValues({ rules: [isNot("a")] }, [dup], null, null, TODAY, [], named)).toEqual({});
    expect(seedValues({ rules: [is("gone")] }, [dup], null, null, TODAY, [], named)).toEqual({});
  });
});

/*
 * "Sprint is current" names no option. It names whichever dated option holds
 * the day the board was read on, so the board rolls over by itself.
 */
describe("a rule that says a dated option is current", () => {
  function sprint(
    id: string,
    name: string,
    startAt: string | null,
    targetAt: string | null,
  ): PropertyDTO["options"][number] {
    return {
      id,
      name,
      color: "#6d5bd0",
      icon: null,
      position: "V",
      startAt,
      targetAt,
      shippedAt: null,
      note: null,
    };
  }

  const sprints: PropertyDTO = {
    id: "p-sprint",
    name: "Sprint",
    type: "select",
    position: "Z",
    config: { dated: true },
    options: [
      sprint("o-s1", "Sprint 1", "2026-09-07", "2026-09-20"),
      sprint("o-s2", "Sprint 2", "2026-09-21", "2026-10-04"),
      sprint("o-s3", "Sprint 3", "2026-10-05", "2026-10-18"),
      sprint("o-later", "Later", null, null),
    ],
  };
  const current: FilterRule = { propertyId: sprints.id, op: "is", values: [CURRENT_KEY] };
  const on = (day: string, value: string | null, property = sprints, rule = current) =>
    matches(task("t", { "p-sprint": value }), rule, property, day, null, NONE, "UTC");

  it("is offered only for a select property with at least one dated option", () => {
    expect(offersCurrent(sprints, [])).toBe(true);
    expect(offersCurrent(status, [])).toBe(false);
    expect(offersCurrent(labels, [])).toBe(false);
    expect(
      offersCurrent({ ...sprints, options: [sprint("o-x", "X", null, "2026-09-30")] }, []),
    ).toBe(true);
    expect(offersCurrent({ ...sprints, type: "multi_select" }, [])).toBe(false);
  });

  it("is offered for an iteration with no switch, and matches as for a select", () => {
    // Sprint 1 shipped; an open one past its end would still be current.
    const iteration: PropertyDTO = {
      ...sprints,
      type: "iteration",
      config: {},
      options: sprints.options.map((o) =>
        o.id === "o-s1" ? { ...o, shippedAt: "2026-09-20" } : o,
      ),
    };
    expect(offersCurrent(iteration, [])).toBe(true);
    expect(on(TODAY, "o-s2", iteration)).toBe(true);
    expect(on(TODAY, "o-s1", iteration)).toBe(false);
  });

  it("is offered only while the property says its options carry dates", () => {
    expect(offersCurrent({ ...sprints, config: {} }, [])).toBe(false);
    expect(offersCurrent({ ...sprints, config: { dated: false } }, [])).toBe(false);
    expect(offersCurrent(sprints, [])).toBe(true);
    /* A rule that already holds the word keeps it, so somebody can take it off. */
    expect(offersCurrent({ ...sprints, config: {} }, [CURRENT_KEY])).toBe(true);
  });

  it("is not offered when no option carries a target", () => {
    const begun = { ...sprints, options: [sprint("o-x", "X", "2026-09-01", null)] };
    expect(offersCurrent(begun, [])).toBe(false);
  });

  it("stays offered to a rule that holds it after the dates are gone", () => {
    expect(offersCurrent(status, [CURRENT_KEY])).toBe(true);
    expect(offersCurrent(labels, [CURRENT_KEY])).toBe(false);
  });

  it("matches the option whose start and target hold today, both edges included", () => {
    expect(on(TODAY, "o-s2")).toBe(true);
    expect(on(TODAY, "o-s1")).toBe(false);
    expect(on("2026-10-04", "o-s2")).toBe(true);
    expect(on("2026-10-05", "o-s2")).toBe(false);
    expect(on("2026-10-05", "o-s3")).toBe(true);
    expect(on("2026-09-20", "o-s1")).toBe(true);
    expect(on(TODAY, null)).toBe(false);
    expect(on(TODAY, "o-later")).toBe(false);
  });

  it("calls an option with only a target current until that day", () => {
    const open = { ...sprints, options: [sprint("o-x", "X", null, "2026-09-30")] };
    expect(on("2020-01-01", "o-x", open)).toBe(true);
    expect(on("2026-09-30", "o-x", open)).toBe(true);
    expect(on("2026-10-01", "o-x", open)).toBe(false);
  });

  it("never calls an option with only a start current", () => {
    const begun = { ...sprints, options: [sprint("o-x", "X", "2026-09-01", null)] };
    expect(on(TODAY, "o-x", begun)).toBe(false);
    expect(on("2026-09-01", "o-x", begun)).toBe(false);
    expect(seedValues({ rules: [current] }, [begun], null, null, TODAY)).toEqual({});
  });

  it("matches nothing when no option is current", () => {
    expect(on("2027-01-01", "o-s3")).toBe(false);
    expect(on("2027-01-01", null)).toBe(false);
    expect(on("2027-01-01", "o-later")).toBe(false);
  });

  it("sits in one rule beside nothing yet", () => {
    const rule: FilterRule = { ...current, values: [CURRENT_KEY, NO_VALUE_KEY] };
    expect(on(TODAY, "o-s2", sprints, rule)).toBe(true);
    expect(on(TODAY, null, sprints, rule)).toBe(true);
    expect(on(TODAY, "o-s1", sprints, rule)).toBe(false);
  });

  it("is not current keeps every task the current option does not hold", () => {
    const rule: FilterRule = { ...current, op: "is_not" };
    expect(on(TODAY, "o-s2", sprints, rule)).toBe(false);
    expect(on(TODAY, "o-s1", sprints, rule)).toBe(true);
    expect(on(TODAY, null, sprints, rule)).toBe(true);
  });

  it("reads 'Sprint is current' and survives a read", () => {
    expect(describeRule(current, sprints, members)).toBe("Sprint is current");
    expect(readFilters({ rules: [current] }, [sprints])).toEqual({ rules: [current] });
  });

  it("keeps the column of the current option on a board grouped by it", () => {
    const columns = sprints.options.map((o) => ({ id: o.id, value: o.id }));
    expect(
      allowedColumns(columns, { rules: [current] }, sprints, TODAY, null).map((c) => c.id),
    ).toEqual(["o-s2"]);
  });

  it("seeds a new task with the current option", () => {
    expect(seedValues({ rules: [current] }, [sprints], null, null, TODAY)).toEqual({
      "p-sprint": "o-s2",
    });
    expect(seedValues({ rules: [current] }, [sprints], null, null, "2027-01-01")).toEqual({});
    expect(seedValues({ rules: [current] }, [sprints], sprints.id, null, TODAY)).toEqual({});
    expect(
      seedNote(seedValues({ rules: [current] }, [sprints], null, null, TODAY), [sprints], members),
    ).toBe("sets Sprint Sprint 2");
  });

  describe("with releases that have only targets", () => {
    const planned: PropertyDTO = {
      ...sprints,
      id: "p-release",
      name: "Release",
      options: [
        sprint("o-12", "v1.2", null, "2026-12-01"),
        sprint("o-13", "v1.3", null, "2027-01-01"),
        sprint("o-14", "v1.4", null, "2027-02-01"),
      ],
    };
    const rule: FilterRule = { propertyId: planned.id, op: "is", values: [CURRENT_KEY] };
    const at = (day: string, value: string) =>
      matches(task("t", { "p-release": value }), rule, planned, day, null, NONE, "UTC");

    it("calls exactly one current, the one whose roadmap bar holds the day", () => {
      for (const day of ["2026-11-10", "2026-12-01", "2026-12-02", "2027-01-15", "2027-02-01"]) {
        const rows = roadmapRows(
          planned,
          [],
          [],
          { doneWhen: null, countBy: null },
          "UTC",
          {},
          day,
        );
        const bar = rows.filter((r) => r.start <= day && day <= r.end).map((r) => r.id);
        expect(bar).toHaveLength(1);
        expect(currentOption(planned, day)).toBe(bar[0]);
        expect(planned.options.filter((o) => at(day, o.id)).map((o) => o.id)).toEqual(bar);
      }
      expect(currentOption(planned, "2026-11-10")).toBe("o-12");
      expect(currentOption(planned, "2026-12-02")).toBe("o-13");
    });

    it("keeps one column and seeds that release", () => {
      const columns = planned.options.map((o) => ({ id: o.id, value: o.id }));
      expect(
        allowedColumns(columns, { rules: [rule] }, planned, "2026-11-10", null).map((c) => c.id),
      ).toEqual(["o-12"]);
      expect(seedValues({ rules: [rule] }, [planned], null, null, "2026-11-10")).toEqual({
        "p-release": "o-12",
      });
    });

    it("hands on to the next once the first ships", () => {
      const shipped = {
        ...planned,
        options: planned.options.map((o) =>
          o.id === "o-12" ? { ...o, shippedAt: "2026-11-10" } : o,
        ),
      };
      // v1.3 starts the day after v1.2's target, so nothing holds the days between.
      expect(currentOption(shipped, "2026-11-10")).toBeNull();
      expect(currentOption(shipped, "2026-12-02")).toBe("o-13");
    });
  });

  describe("on an iteration", () => {
    // Sprint 1 shipped, as a sprint before the current one has.
    const iteration: PropertyDTO = {
      ...sprints,
      type: "iteration",
      config: {},
      options: sprints.options.map((o) =>
        o.id === "o-s1" ? { ...o, shippedAt: "2026-09-20" } : o,
      ),
    };

    it("names the one option that holds today, and nothing when none or two do", () => {
      expect(currentOption(iteration, TODAY)).toBe("o-s2");
      expect(currentOption(iteration, "2026-01-01")).toBeNull();
      const overlap = {
        ...iteration,
        options: [...iteration.options, sprint("o-x", "X", "2026-09-15", "2026-09-30")],
      };
      expect(currentOption(overlap, TODAY)).toBeNull();
      expect(currentOption(labels, TODAY)).toBeNull();
    });

    it("seeds the current option under 'is current' when no column decides it", () => {
      const rule: FilterRule = { ...current, propertyId: iteration.id };
      expect(seedValues({ rules: [rule] }, [iteration], null, null, TODAY)).toEqual({
        "p-sprint": "o-s2",
      });
      expect(seedValues({ rules: [rule] }, [iteration], iteration.id, null, TODAY)).toEqual({});
      expect(seedValues({ rules: [rule] }, [iteration], null, null, "2026-01-01")).toEqual({});
    });

    it("starts a board grouped by it on 'is current'", () => {
      expect(startsOnCurrent({ rules: [] }, iteration, TODAY)).toEqual({ rules: [current] });
      const other: FilterRule = { propertyId: status.id, op: "is", values: ["o-todo"] };
      expect(startsOnCurrent({ rules: [other] }, iteration, TODAY)).toEqual({
        rules: [other, current],
      });
      // The rule survives the reading every board does, so its chip is drawn.
      expect(readFilters(startsOnCurrent({ rules: [] }, iteration, TODAY), [iteration])).toEqual({
        rules: [current],
      });
    });

    it("writes nothing when no option that still has a column holds today", () => {
      // No option holds the day: the rule would take every column away.
      expect(startsOnCurrent({ rules: [] }, iteration, "2026-01-01")).toEqual({ rules: [] });
      // Every dated sprint has shipped, so none has a column either.
      const shipped = {
        ...iteration,
        options: iteration.options.map((o) =>
          o.id === "o-s2" || o.id === "o-s3" ? { ...o, shippedAt: "2026-09-20T10:00:00.000Z" } : o,
        ),
      };
      expect(startsOnCurrent({ rules: [] }, shipped, TODAY)).toEqual({ rules: [] });
    });

    describe("shipped before its end", () => {
      // Sprint 2 runs to 2026-10-04 and ships on 2026-09-28; Sprint 3 starts 2026-10-05.
      const day = "2026-09-28";
      const early: PropertyDTO = {
        ...iteration,
        options: iteration.options.map((o) => (o.id === "o-s2" ? { ...o, shippedAt: day } : o)),
      };
      const rule: FilterRule = { ...current, propertyId: early.id };

      it("is not current, and the next open sprint is", () => {
        expect(currentOption(early, day)).toBe("o-s3");
        expect(currentOption(early, "2026-10-04")).toBe("o-s3");
        expect(currentOption(early, "2026-10-05")).toBe("o-s3");
      });

      it("hands its matches, its column and its seed to the next sprint", () => {
        expect(on(day, "o-s2", early)).toBe(false);
        expect(on(day, "o-s3", early)).toBe(true);
        const columns = early.options.map((o) => ({ id: o.id, value: o.id }));
        expect(
          allowedColumns(columns, { rules: [rule] }, early, day, null).map((c) => c.id),
        ).toEqual(["o-s3"]);
        expect(seedValues({ rules: [rule] }, [early], null, null, day)).toEqual({
          "p-sprint": "o-s3",
        });
        expect(startsOnCurrent({ rules: [] }, early, day)).toEqual({ rules: [rule] });
      });

      it("takes the next by start, not by the Settings order", () => {
        const shuffled = { ...early, options: [...early.options].reverse() };
        expect(currentOption(shuffled, day)).toBe("o-s3");
      });

      it("hands on nothing before the shipped sprint began", () => {
        expect(currentOption(early, "2026-09-01")).toBeNull();
      });

      it("never calls a shipped sprint current, even inside its dates", () => {
        expect(on("2026-09-25", "o-s2", early)).toBe(false);
        // A dated select ends with Ship too, and has no next sprint to hand on to.
        const release = {
          ...sprints,
          options: sprints.options.map((o) => (o.id === "o-s2" ? { ...o, shippedAt: day } : o)),
        };
        expect(currentOption(release, day)).toBeNull();
      });
    });

    it("keeps a sprint past its end current until somebody ships it", () => {
      // Sprint 2 ended on 2026-10-04 and nobody shipped it; Sprint 3 holds the day.
      const day = "2026-10-08";
      expect(currentOption(iteration, day)).toBe("o-s2");
      expect(on(day, "o-s2", iteration)).toBe(true);
      expect(on(day, "o-s3", iteration)).toBe(false);
      const columns = iteration.options.map((o) => ({ id: o.id, value: o.id }));
      expect(
        allowedColumns(columns, { rules: [current] }, iteration, day, null).map((c) => c.id),
      ).toEqual(["o-s2"]);
      // Long after every end, the oldest open sprint is still the one.
      expect(currentOption(iteration, "2027-01-01")).toBe("o-s2");

      // Once it ships, the next sprint is current by its dates.
      const shipped = {
        ...iteration,
        options: iteration.options.map((o) => (o.id === "o-s2" ? { ...o, shippedAt: day } : o)),
      };
      expect(currentOption(shipped, day)).toBe("o-s3");
    });

    it("lets a dated select end on its target, because only a sprint waits for Ship", () => {
      expect(currentOption(sprints, "2026-10-08")).toBe("o-s3");
      expect(on("2027-01-01", "o-s3")).toBe(false);
    });

    it("leaves a view that already asks about it, and a dated select, alone", () => {
      const kept: FilterRule = { propertyId: iteration.id, op: "is", values: ["o-s1"] };
      expect(startsOnCurrent({ rules: [kept] }, iteration, TODAY)).toEqual({ rules: [kept] });
      expect(startsOnCurrent({ rules: [] }, sprints, TODAY)).toEqual({ rules: [] });
      expect(startsOnCurrent({ rules: [] }, status, TODAY)).toEqual({ rules: [] });
    });

    it("counts a write as grouping only when the property changes and the view is a board", () => {
      const board = { kind: "board", groupById: "p-status" };
      expect(groupsAnew(board, { kind: "board", groupById: "p-sprint" })).toBe(true);
      expect(groupsAnew(board, board)).toBe(false);
      expect(groupsAnew(board, { kind: "list", groupById: "p-sprint" })).toBe(false);
      expect(groupsAnew(board, { kind: "roadmap", groupById: "p-sprint" })).toBe(false);
      expect(
        groupsAnew({ kind: "list", groupById: null }, { kind: "board", groupById: "p-sprint" }),
      ).toBe(true);
    });

    it("does not come back when a list or a roadmap becomes the same board again", () => {
      const after = { kind: "board", groupById: "p-sprint" };
      expect(groupsAnew({ kind: "list", groupById: "p-sprint" }, after)).toBe(false);
      expect(groupsAnew({ kind: "roadmap", groupById: "p-sprint" }, after)).toBe(false);
    });

    it("adds nothing when the writer's own lens already asks about it", () => {
      const mine: FilterRule = { propertyId: iteration.id, op: "is", values: ["o-s3"] };
      expect(startsOnCurrent({ rules: [] }, iteration, TODAY, { rules: [mine] })).toEqual({
        rules: [],
      });
      const other: FilterRule = { propertyId: status.id, op: "is", values: ["o-todo"] };
      expect(startsOnCurrent({ rules: [] }, iteration, TODAY, { rules: [other] })).toEqual({
        rules: [current],
      });
    });
  });
});
