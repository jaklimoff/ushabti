import { canManage } from "./roles";
import type { BoardData } from "./types";

/** A lone owner's board stops saying how to start at this many tasks ever made. */
export const TASKS_TO_LEARN = 5;

/**
 * Where the box that says how to start stands: `everywhere`, `desk` for not
 * on a phone, where it would lie over the cards, or null for nowhere.
 *
 * It goes with the first task. For somebody who runs the board alone it stays
 * until the fifth, because the teammate and the agent are still to come, and
 * it counts tasks ever made, so an archive never brings it back.
 */
export function firstSteps(
  board: Pick<BoardData, "project" | "members" | "tasks">,
): "everywhere" | "desk" | null {
  const empty = board.tasks.length === 0;
  const alone = board.members.length === 1 && canManage(board.project.role);
  if (!alone) return empty ? "everywhere" : null;
  if (board.project.tasksMade >= TASKS_TO_LEARN) return null;
  return empty ? "everywhere" : "desk";
}
