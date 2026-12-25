import { describe, expect, it } from "vitest";
import { firstPageBoard, namedArchived } from "@/lib/archived-named";
import { PARENT_KEY } from "@/lib/filters";
import type { ArchivedTaskDTO, BoardData, PropertyDTO, TaskDTO, ViewDTO } from "@/lib/types";

const property = (id: string, type: PropertyDTO["type"]): PropertyDTO =>
  ({ id, name: id, type, position: "a", config: {}, options: [] }) as PropertyDTO;

const live = (id: string, values: TaskDTO["values"] = {}, parentId: string | null = null) =>
  ({ id, values, parentId }) as TaskDTO;

const gone = (n: number): ArchivedTaskDTO => ({
  id: `a${n}`,
  number: n,
  key: `TST-${n}`,
  title: `Archived ${n}`,
  position: "a",
  archivedAt: "2026-12-01T00:00:00.000Z",
  shippedIn: null,
});

const view = (rules: ViewDTO["filters"]["rules"], lens: ViewDTO["lens"]["rules"] = []) =>
  ({ id: "v", filters: { rules }, lens: { rules: lens } }) as ViewDTO;

function board(over: Partial<BoardData>): BoardData {
  return {
    properties: [property("rel", "relation"), property("tags", "multi_select")],
    views: [view([])],
    tasks: [],
    archived: Array.from({ length: 2000 }, (_, i) => gone(i + 1)),
    archivedStamp: "stamp",
    ...over,
  } as BoardData;
}

describe("namedArchived", () => {
  it("names a Tasks value and a parent of a live task", () => {
    const named = namedArchived(
      board({ tasks: [live("t1", { rel: ["a3"] }, "a7"), live("t2", { tags: ["a9"] })] }),
    );
    expect([...named].sort()).toEqual(["a3", "a7"]);
  });

  it("names a Tasks rule and a parent rule of a view and of a lens", () => {
    const named = namedArchived(
      board({
        views: [
          view(
            [{ propertyId: "rel", op: "is", values: ["a1"] }],
            [{ propertyId: PARENT_KEY, op: "is", values: ["a2"] }],
          ),
          view([{ propertyId: "tags", op: "is", values: ["a4"] }]),
        ],
      }),
    );
    expect([...named].sort()).toEqual(["a1", "a2"]);
  });
});

describe("firstPageBoard", () => {
  it("carries no archived task that nothing names, and no stamp", () => {
    const first = firstPageBoard(board({ tasks: [live("t1")] }));
    expect(first.archived).toEqual([]);
    expect(first.archivedStamp).toBeUndefined();
    expect(JSON.stringify(first)).not.toContain("Archived 1");
  });

  it("keeps the named ones whole", () => {
    const first = firstPageBoard(
      board({
        tasks: [live("t1", { rel: ["a5"] })],
        views: [view([{ propertyId: "rel", op: "is", values: ["a6", "t1"] }])],
      }),
    );
    expect(first.archived).toEqual([gone(5), gone(6)]);
    expect(first.tasks).toEqual([live("t1", { rel: ["a5"] })]);
  });
});
