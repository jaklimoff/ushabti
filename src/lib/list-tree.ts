/**
 * The rows of a list that shows each parent's parts under it.
 *
 * This is the one place that decides them. The filter picks the top rows: a
 * task that passes is a top row unless its parent passes too, and then it is
 * under that parent. An open parent shows all of its parts, whether they pass
 * or not, because a view that asks for the epics is asking what is in each
 * one. A part whose parent does not pass is a top row of its own, so nothing
 * the filter lets through goes missing. That is the owner's decision of
 * 2026-11-28, and it holds only in this mode: a flat list draws exactly what
 * passes.
 *
 * Parents are one level deep, so a part is never a parent here.
 */

import type { TaskDTO } from "./types";

export type TreeRow = {
  task: TaskDTO;
  /** 0 for a top row, 1 for a part under its parent. */
  depth: 0 | 1;
  /** A top row that has parts on the board, so it carries a chevron. */
  parent: boolean;
  /** A parent whose parts are drawn under it. */
  open: boolean;
  /** The last part under its parent, where the guide line turns. */
  last: boolean;
};

export function listTree({
  tasks,
  passing,
  order,
  open,
}: {
  /** Every task on the board, in any order. A part that does not pass comes from here. */
  tasks: TaskDTO[];
  /** The tasks that pass the view's filters, as `mergeFilters` reads them. */
  passing: TaskDTO[];
  /** The view's order: its sort, or the rank. Top rows and parts both follow it. */
  order: (tasks: TaskDTO[]) => TaskDTO[];
  /** The parents this person opened. */
  open: ReadonlySet<string>;
}): TreeRow[] {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const passes = new Set(passing.map((t) => t.id));

  /* The parts of each parent, in the view's order. Only a parent on the board
     counts: a part of a deleted or archived parent is a loose task here. */
  const partsOf = new Map<string, TaskDTO[]>();
  for (const task of order(tasks)) {
    if (!task.parentId || !byId.has(task.parentId)) continue;
    const parts = partsOf.get(task.parentId);
    if (parts) parts.push(task);
    else partsOf.set(task.parentId, [task]);
  }

  const under = (task: TaskDTO) =>
    task.parentId !== null && byId.has(task.parentId) && passes.has(task.parentId);

  const rows: TreeRow[] = [];
  for (const task of order(passing)) {
    if (under(task)) continue;
    const parts = partsOf.get(task.id) ?? [];
    const isOpen = parts.length > 0 && open.has(task.id);
    rows.push({ task, depth: 0, parent: parts.length > 0, open: isOpen, last: false });
    if (!isOpen) continue;
    parts.forEach((part, at) => {
      /* A part is only ever under its own parent, and a parent is a top row
         once, so a part cannot appear twice. */
      rows.push({
        task: part,
        depth: 1,
        parent: false,
        open: false,
        last: at === parts.length - 1,
      });
    });
  }
  return rows;
}
