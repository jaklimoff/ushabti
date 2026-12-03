import { describe, expect, it } from "vitest";
import {
  applyFilters,
  clashOf,
  clashSaid,
  describeRule,
  filterProperties,
  matches,
  mergeFilters,
  opsFor,
  PARENT_KEY,
  PARENT_PROPERTY,
  readFilters,
  seedNote,
  seedValues,
} from "../filters";
import { listTree } from "../list-tree";
import { matchedChip, type SourceBoard } from "../lists";
import type { ArchivedTaskDTO, FilterRule, PropertyDTO, TaskDTO } from "../types";

const PRIORITY: PropertyDTO = {
  id: "p-pri",
  name: "Priority",
  type: "select",
  position: "V",
  config: {},
  options: [],
};

function task(id: string, parentId: string | null = null): TaskDTO {
  return {
    id,
    number: 1,
    key: `USH-${id}`,
    title: `Task ${id}`,
    description: "",
    position: id,
    createdAt: "2026-12-01T10:00:00.000Z",
    updatedAt: "2026-12-01T10:00:00.000Z",
    archivedAt: null,
    values: {},
    checklistTotal: 0,
    checklistDone: 0,
    commentCount: 0,
    blockedBy: [],
    parts: null,
    parentId,
  };
}

const NONE: ReadonlySet<string> = new Set();
const TODAY = "2026-12-02";

/* An epic with two parts, a loose task, and a second epic with one part. */
const EPIC = task("1");
const PART_A = task("2", "1");
const PART_B = task("3", "1");
const LOOSE = task("4");
const OTHER = task("5");
const PART_C = task("6", "5");
const ALL = [EPIC, PART_A, PART_B, LOOSE, OTHER, PART_C];

const OLD: ArchivedTaskDTO = {
  id: "9",
  number: 9,
  key: "USH-9",
  title: "An old epic",
  position: "z",
  archivedAt: "2026-11-01T10:00:00.000Z",
  shippedIn: null,
};

function shown(rule: FilterRule): string[] {
  return applyFilters(ALL, { rules: [rule] }, [PRIORITY], TODAY, null, NONE, "UTC").map(
    (t) => t.id,
  );
}

describe("Parent as a filter word", () => {
  it("is offered among the built-in words, after the properties", () => {
    const names = filterProperties([PRIORITY]).map((p) => p.name);
    expect(names[0]).toBe("Priority");
    expect(names).toContain("Parent");
    expect(names.indexOf("Parent")).toBeGreaterThan(names.indexOf("Blocked"));
    expect(names.indexOf("Parent")).toBeLessThan(names.indexOf("Created"));
  });

  it("asks what a Tasks rule asks", () => {
    expect(opsFor(PARENT_PROPERTY)).toEqual(["is", "is_not", "empty", "not_empty"]);
  });
});

describe("matching on the parent", () => {
  it("is X shows exactly the direct parts of X", () => {
    expect(shown({ propertyId: PARENT_KEY, op: "is", values: ["1"] })).toEqual(["2", "3"]);
  });

  it("is X or Y shows the parts of either", () => {
    expect(shown({ propertyId: PARENT_KEY, op: "is", values: ["1", "5"] })).toEqual([
      "2",
      "3",
      "6",
    ]);
  });

  it("is not X keeps the tasks with no parent", () => {
    expect(shown({ propertyId: PARENT_KEY, op: "is_not", values: ["1"] })).toEqual([
      "1",
      "4",
      "5",
      "6",
    ]);
  });

  it("is empty shows only the top-level tasks, and is not empty only the parts", () => {
    expect(shown({ propertyId: PARENT_KEY, op: "empty" })).toEqual(["1", "4", "5"]);
    expect(shown({ propertyId: PARENT_KEY, op: "not_empty" })).toEqual(["2", "3", "6"]);
  });

  it("does not count a grandparent", () => {
    const deep = task("7", "2");
    const rule: FilterRule = { propertyId: PARENT_KEY, op: "is", values: ["1"] };
    expect(matches(deep, rule, PARENT_PROPERTY, TODAY, null, NONE, "UTC")).toBe(false);
  });

  it("a deleted parent still counts in the rule", () => {
    const orphan = task("8", "gone");
    const rule: FilterRule = { propertyId: PARENT_KEY, op: "is", values: ["gone", "1"] };
    expect(matches(orphan, rule, PARENT_PROPERTY, TODAY, null, NONE, "UTC")).toBe(true);
    expect(matches(LOOSE, rule, PARENT_PROPERTY, TODAY, null, NONE, "UTC")).toBe(false);
  });
});

describe("reading a Parent rule", () => {
  it("keeps it, including a task that is gone", () => {
    const one = "00000000-0000-4000-8000-000000000001";
    const gone = "00000000-0000-4000-8000-00000000dead";
    const raw = {
      rules: [{ propertyId: PARENT_KEY, op: "is", values: [one, gone, 7, one, "not an id"] }],
    };
    expect(readFilters(raw, [PRIORITY]).rules).toEqual([
      { propertyId: PARENT_KEY, op: "is", values: [one, gone] },
    ]);
  });

  it("keeps the bare operators and drops one a Tasks rule does not ask", () => {
    const raw = {
      rules: [
        { propertyId: PARENT_KEY, op: "empty" },
        { propertyId: PARENT_KEY, op: "not_empty", values: ["1"] },
        { propertyId: PARENT_KEY, op: "contains", text: "x" },
        { propertyId: PARENT_KEY, op: "is", values: [] },
      ],
    };
    expect(readFilters(raw, []).rules).toEqual([
      { propertyId: PARENT_KEY, op: "empty" },
      { propertyId: PARENT_KEY, op: "not_empty" },
    ]);
  });

  it("is one property to the clash guard", () => {
    const view = { rules: [{ propertyId: PARENT_KEY, op: "is", values: ["1"] }] as FilterRule[] };
    const lens = { rules: [{ propertyId: PARENT_KEY, op: "empty" }] as FilterRule[] };
    const clash = clashOf(view, lens, [PRIORITY]);
    expect(clash?.id).toBe(PARENT_KEY);
    expect(clashSaid(clash!)).toBe(
      "The view already filters Parent. Remove it for everyone first.",
    );
    expect(clashOf({ rules: [] }, lens, [PRIORITY])).toBeNull();
    expect(mergeFilters({ rules: [] }, lens)).toEqual(lens);
  });
});

describe("saying a Parent rule", () => {
  const named = [...ALL, OLD];

  it("names the parent by its key", () => {
    const rule: FilterRule = { propertyId: PARENT_KEY, op: "is", values: ["1"] };
    expect(describeRule(rule, PARENT_PROPERTY, [], [], named)).toBe("Parent is USH-1");
    const not: FilterRule = { propertyId: PARENT_KEY, op: "is_not", values: ["9"] };
    expect(describeRule(not, PARENT_PROPERTY, [], [], named)).toBe("Parent is not USH-9");
    expect(describeRule({ propertyId: PARENT_KEY, op: "empty" }, PARENT_PROPERTY, [])).toBe(
      "Parent is empty",
    );
  });

  it("reads a deleted parent as a deleted task", () => {
    const rule: FilterRule = { propertyId: PARENT_KEY, op: "is", values: ["gone"] };
    expect(describeRule(rule, PARENT_PROPERTY, [], [], named)).toBe("Parent is a deleted task");
  });

  it("names the task's own parent on a list's chip", () => {
    const board = {
      project: {},
      today: TODAY,
      members: [],
      former: [],
      properties: [PRIORITY],
      tasks: ALL,
      runs: [],
    } as unknown as SourceBoard;
    const rule: FilterRule = { propertyId: PARENT_KEY, op: "is", values: ["1", "5"] };
    expect(matchedChip(PART_C, rule, board)?.text).toBe("Parent is USH-5");
    expect(matchedChip(LOOSE, { propertyId: PARENT_KEY, op: "empty" }, board)?.text).toBe(
      "No parent",
    );
  });
});

describe("a task added under a Parent rule", () => {
  const named = [...ALL, OLD];
  const seed = (rule: FilterRule) =>
    seedValues({ rules: [rule] }, [PRIORITY], null, "me", TODAY, [], named);

  it("is made a part of the one parent, and the composer says so", () => {
    const made = seed({ propertyId: PARENT_KEY, op: "is", values: ["1"] });
    expect(made).toEqual({ [PARENT_KEY]: "1" });
    expect(seedNote(made, [PRIORITY], [], {}, named)).toBe("sets Parent USH-1");
  });

  it("has no parent when the rule names a deleted or archived task", () => {
    expect(seed({ propertyId: PARENT_KEY, op: "is", values: ["gone"] })).toEqual({});
    expect(seed({ propertyId: PARENT_KEY, op: "is", values: ["9"] })).toEqual({});
  });

  it("has no parent when the parent is a part itself, as the parent route refuses", () => {
    expect(seed({ propertyId: PARENT_KEY, op: "is", values: ["2"] })).toEqual({});
  });

  it("has no parent under a rule with no single answer", () => {
    expect(seed({ propertyId: PARENT_KEY, op: "is", values: ["1", "5"] })).toEqual({});
    expect(seed({ propertyId: PARENT_KEY, op: "is_not", values: ["1"] })).toEqual({});
    expect(seed({ propertyId: PARENT_KEY, op: "empty" })).toEqual({});
    expect(seed({ propertyId: PARENT_KEY, op: "not_empty" })).toEqual({});
  });
});

describe("a nested list under Parent is X", () => {
  it("shows the parts as top rows, because their parent does not pass", () => {
    const passing = applyFilters(
      ALL,
      { rules: [{ propertyId: PARENT_KEY, op: "is", values: ["1"] }] },
      [],
      TODAY,
      null,
      NONE,
      "UTC",
    );
    const rows = listTree({ tasks: ALL, passing, order: (t) => t, open: new Set(["1"]) });
    expect(rows.map((r) => [r.task.id, r.depth])).toEqual([
      ["2", 0],
      ["3", 0],
    ]);
  });
});
