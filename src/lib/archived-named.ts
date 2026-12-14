import { PARENT_KEY } from "./filters";
import type { BoardData } from "./types";

/**
 * The board as its first page carries it: only the archived tasks the first
 * paint names, and no stamp.
 *
 * A project with thousands of archived tasks sent every one in the HTML of
 * every board it opened, only for a search to look through later. The first
 * paint names an archived task in three ways: a Tasks value of a live task, a
 * live task's parent, and a Tasks rule — the parent's too — of a view or of
 * the person's lens. Those stay, so nothing drawn changes when the rest
 * lands. With no stamp the stream's `ready` read asks for the whole list,
 * which it reads anyway, so there is no request of its own.
 */
export function firstPageBoard(board: BoardData): BoardData {
  const named = namedArchived(board);
  const { archivedStamp: _stamp, ...rest } = board;
  return { ...rest, archived: board.archived.filter((t) => named.has(t.id)) };
}

/** The ids of every task the first paint can name, live or archived. */
export function namedArchived(
  board: Pick<BoardData, "properties" | "views" | "tasks">,
): Set<string> {
  const linking = new Set(board.properties.filter((p) => p.type === "relation").map((p) => p.id));
  linking.add(PARENT_KEY);
  const named = new Set<string>();
  for (const task of board.tasks) {
    if (task.parentId) named.add(task.parentId);
    for (const id of linking) {
      const value = task.values[id];
      if (Array.isArray(value)) for (const v of value) named.add(v);
    }
  }
  for (const view of board.views) {
    for (const rule of [...view.filters.rules, ...view.lens.rules]) {
      if (!linking.has(rule.propertyId)) continue;
      for (const v of rule.values ?? []) named.add(v);
    }
  }
  return named;
}
