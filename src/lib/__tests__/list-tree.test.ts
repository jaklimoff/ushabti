import { describe, expect, test } from "vitest";
import { sortByPosition } from "@/lib/board";
import { listTree } from "@/lib/list-tree";
import type { TaskDTO } from "@/lib/types";

function withTask(data: { tasks: TaskDTO[] }, title: string): TaskDTO {
  const n = data.tasks.length + 1;
  const task = {
    id: `t${n}`,
    key: `K-${n}`,
    title,
    position: String(n).padStart(4, "0"),
    parentId: null,
  } as unknown as TaskDTO;
  data.tasks.push(task);
  return task;
}

function setUp() {
  const data = { tasks: [] as TaskDTO[] };
  const epic = withTask(data, "Epic");
  const a = withTask(data, "Part A");
  const b = withTask(data, "Part B");
  const loose = withTask(data, "Loose");
  const other = withTask(data, "Other epic");
  const c = withTask(data, "Part C");
  a.parentId = epic.id;
  b.parentId = epic.id;
  c.parentId = other.id;
  return { tasks: data.tasks, epic, a, b, loose, other, c };
}

const shape = (rows: ReturnType<typeof listTree>) =>
  rows.map(
    (r) => `${"  ".repeat(r.depth)}${r.task.title}${r.parent ? (r.open ? " v" : " >") : ""}`,
  );

describe("listTree", () => {
  test("everything starts folded, with the parts under their parents", () => {
    const s = setUp();
    const rows = listTree({
      tasks: s.tasks,
      passing: s.tasks,
      order: sortByPosition,
      open: new Set(),
    });
    expect(shape(rows)).toEqual(["Epic >", "Loose", "Other epic >"]);
  });

  test("an open parent draws its parts, and the last one is marked", () => {
    const s = setUp();
    const rows = listTree({
      tasks: s.tasks,
      passing: s.tasks,
      order: sortByPosition,
      open: new Set([s.epic.id]),
    });
    expect(shape(rows)).toEqual(["Epic v", "  Part A", "  Part B", "Loose", "Other epic >"]);
    expect(rows.map((r) => r.last)).toEqual([false, false, true, false, false]);
    expect(rows[1].depth).toBe(1);
  });

  test("a parent that passes shows a part that does not", () => {
    const s = setUp();
    const rows = listTree({
      tasks: s.tasks,
      passing: [s.epic, s.other],
      order: sortByPosition,
      open: new Set([s.epic.id, s.other.id]),
    });
    expect(shape(rows)).toEqual(["Epic v", "  Part A", "  Part B", "Other epic v", "  Part C"]);
  });

  test("a part whose parent does not pass is a top row of its own", () => {
    const s = setUp();
    const rows = listTree({
      tasks: s.tasks,
      passing: [s.a, s.loose],
      order: sortByPosition,
      open: new Set([s.epic.id]),
    });
    expect(shape(rows)).toEqual(["Part A", "Loose"]);
    expect(rows.every((r) => r.depth === 0)).toBe(true);
  });

  test("a part is never drawn twice", () => {
    const s = setUp();
    const rows = listTree({
      tasks: s.tasks,
      passing: s.tasks,
      order: sortByPosition,
      open: new Set([s.epic.id, s.other.id]),
    });
    const ids = rows.map((r) => r.task.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBe(s.tasks.length);
  });

  test("top rows and the parts under a parent both follow the sort", () => {
    const s = setUp();
    const byTitleDown = (tasks: TaskDTO[]) =>
      [...tasks].sort((x, y) => y.title.localeCompare(x.title));
    const rows = listTree({
      tasks: s.tasks,
      passing: s.tasks,
      order: byTitleDown,
      open: new Set([s.epic.id]),
    });
    expect(shape(rows)).toEqual(["Other epic >", "Loose", "Epic v", "  Part B", "  Part A"]);
  });

  test("a part of a parent that is not on the board is a loose task", () => {
    const s = setUp();
    s.a.parentId = "gone";
    const rows = listTree({
      tasks: s.tasks,
      passing: [s.a],
      order: sortByPosition,
      open: new Set(["gone"]),
    });
    expect(shape(rows)).toEqual(["Part A"]);
  });
});
