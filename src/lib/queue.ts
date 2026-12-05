import { sortByPosition } from "./board";
import { cardItems, mainBoardGroupById, readCardView } from "./card-view";
import { applyFilters, waitingTasks } from "./filters";
import { sortTasks } from "./sort";
import type { BoardData, RunStatus, TaskDTO } from "./types";

/**
 * One task of a queue, with the facts a watcher decides from. It carries no
 * "mine" and no "free": a claim also closes the caller's own hand-over, so
 * what counts as free is the reader's to say.
 */
export type QueueTaskDTO = {
  id: string;
  key: string;
  /** The users the task's person values name, each once. */
  assigneeIds: string[];
  /** The task's open run, a waiting or a handed-over one too, or null. */
  run: { id: string; agentId: string; status: RunStatus } | null;
  updatedAt: string;
};

export type QueueDTO = {
  view: { id: string; name: string };
  tasks: QueueTaskDTO[];
};

/**
 * The tasks one view shows, in the view's order: the queue an agent works
 * from. It walks the store's own steps — the same card view, the same
 * `applyFilters`, the rank and then `sortTasks` — so the queue and the screen
 * cannot disagree.
 *
 * It reads the view's rules and the view's order and never a lens: a lens is
 * one person's screen, and the queue is the team's. "Me" in a rule is
 * `viewer`, the caller. A board's columns do not reorder it; the order inside
 * every column is this one.
 */
export function viewQueue(data: BoardData, viewId: string, viewer: string): QueueDTO | null {
  const view = data.views.find((v) => v.id === viewId);
  if (!view) return null;

  const groupById = mainBoardGroupById(data.views);
  const projectCardView = readCardView(data.cardView, data.properties, groupById);
  const cardView = readCardView(view.cardView, data.properties, groupById, projectCardView, {
    kind: view.kind,
    groupById: view.groupById,
  });
  const items = cardItems(cardView, data.properties, data.rowRanks);

  const shown = applyFilters(
    data.tasks,
    view.filters,
    data.properties,
    data.today,
    viewer,
    waitingTasks(data.runs),
    data.project.timeZone,
  );
  const ordered = sortTasks(sortByPosition(shown), view.sort, items, data.members, data.former);

  const people = data.properties.filter((p) => p.type === "person");
  const runs = new Map(data.runs.map((r) => [r.taskId, r]));
  const row = (t: TaskDTO): QueueTaskDTO => {
    const run = runs.get(t.id);
    return {
      id: t.id,
      key: t.key,
      assigneeIds: [
        ...new Set(
          people
            .map((p) => t.values[p.id])
            .filter((v): v is string => typeof v === "string" && v !== ""),
        ),
      ],
      run: run ? { id: run.id, agentId: run.agent.id, status: run.status } : null,
      updatedAt: t.updatedAt,
    };
  };

  return { view: { id: view.id, name: view.name }, tasks: ordered.map(row) };
}
