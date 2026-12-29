"use client";

import { useCallback } from "react";
import { deletedSaid } from "@/lib/deleted";
import { errorText } from "@/lib/error-text";
import { PARENT_KEY } from "@/lib/filters";
import type { ShipDone } from "@/lib/ship";
import type { BoardData, TaskDTO } from "@/lib/types";
import type { BoardWrites, Store } from "./store-types";

/** A task made, deleted, archived, shipped and put back, and a word to its run. */
export function useTaskActions(
  data: BoardData,
  { projectId, setData, tracked, guarded, refresh, notify }: BoardWrites,
) {
  /*
   * Two questions about a write that can free a card which is not the card
   * being written.
   *
   * What a task waits on is worked out on the server, because over is a rule
   * about another task — archived, or holding the one option this project
   * calls done. So the browser cannot see that a task somebody just archived
   * has stopped holding another one up, and the write has to be followed by a
   * read of the board.
   *
   * These two say when that can have happened, so the read is asked for only
   * then. A board with no links, and a project that never named an option,
   * pay nothing.
   */
  /* A task that goes may also be a part, and the board does not carry which
     parent it is a part of. So while any card counts its parts, the count is
     read again rather than guessed here. */
  const holdsUpACard = useCallback(
    (taskId: string) => {
      const key = data.tasks.find((t) => t.id === taskId)?.key;
      if (key && data.tasks.some((t) => t.blockedBy.includes(key))) return true;
      const known = !!key || data.archived.some((t) => t.id === taskId);
      return known && data.tasks.some((t) => t.parts !== null);
    },
    [data.archived, data.tasks],
  );

  const saysDone = useCallback(
    (propertyId: string) => data.project.doneWhen?.propertyId === propertyId,
    [data.project.doneWhen],
  );

  const createTask = useCallback<Store["createTask"]>(
    async (input) => {
      /* A seeded parent is a link, not a value: it goes as its own field. */
      const { [PARENT_KEY]: parent, ...valuesOf } = input.values ?? {};
      try {
        /* What the route really answers: the row it wrote, and the key it
           wears. Not a whole card — calling it one is how a card reached the
           board without the fields that are counted or joined. */
        const { task } = await tracked.post<{
          task: Pick<
            TaskDTO,
            | "id"
            | "number"
            | "key"
            | "title"
            | "description"
            | "position"
            | "createdAt"
            | "updatedAt"
            | "values"
            | "parentId"
          >;
        }>(`/api/projects/${projectId}/tasks`, {
          title: input.title,
          values: valuesOf,
          ...(typeof parent === "string" ? { parentId: parent } : {}),
          afterId: input.afterId ?? null,
          atTop: input.atTop ?? false,
        });
        /* The route answers with the row it wrote, the key it wears and the
           values it stored, which hold the type's defaults the composer never
           sent. Nothing that is counted or joined: a task a moment old has no
           checklist, no comments, and nothing to wait on. */
        const complete: TaskDTO = {
          ...task,
          values: task.values ?? {},
          checklistTotal: 0,
          checklistDone: 0,
          commentCount: 0,
          blockedBy: [],
          parts: null,
          parentId: task.parentId ?? null,
          description: task.description ?? "",
          archivedAt: null,
        };
        /* The number is the project's count of tasks ever made, and this tab
           skips its own echo, so nothing else would tell the board. */
        setData((current) => ({
          ...current,
          project: {
            ...current.project,
            tasksMade: Math.max(current.project.tasksMade, complete.number),
          },
          tasks: [...current.tasks, complete],
        }));
        return complete;
      } catch (err) {
        notify(errorText(err, "The task did not save."));
        return null;
      }
    },
    [notify, projectId, setData, tracked],
  );

  /*
   * This one waits for the board rather than drawing the answer itself: a
   * deleted task is on no list the browser holds, so there is nothing here to
   * draw it from. It comes back live or archived — whichever it was — and only the
   * server knows which.
   */
  const undeleteTask = useCallback<Store["undeleteTask"]>(
    async (taskId) =>
      guarded(async () => {
        await tracked.post(`/api/tasks/${taskId}/restore`, {});
        await refresh();
      }),
    [guarded, refresh, tracked],
  );

  /*
   * A delete is the one press on this board with a way back. The toast
   * carries the quick way, Undo, and names the slow one, the archive page, with
   * the days the server counted — the toast goes in seconds and the archive
   * page does not. It is written out here rather than through `guarded`, which throws the
   * answer away, and the answer is the only place the window is.
   *
   * Undo is tied to the id read here, not to whatever is open when it is
   * pressed, so a press after somebody moved on still brings back this task.
   */
  const deleteTask = useCallback<Store["deleteTask"]>(
    async (taskId) => {
      /* The key, read before the row goes. By the time the answer lands there
         is nothing left in either list to read it off. */
      const key =
        data.tasks.find((t) => t.id === taskId)?.key ??
        data.archived.find((t) => t.id === taskId)?.key ??
        null;
      const holdsUp = holdsUpACard(taskId);

      setData((current) => ({
        ...current,
        tasks: current.tasks.filter((t) => t.id !== taskId),
        archived: current.archived.filter((t) => t.id !== taskId),
      }));

      try {
        const said = await tracked.del<{ goesAt?: string }>(`/api/tasks/${taskId}`);
        if (key)
          notify(deletedSaid(key, said?.goesAt ?? null), "info", {
            label: "Undo",
            run: () => void undeleteTask(taskId),
          });
        /* A deleted task is on no board, so it blocks nothing any more. */
        if (holdsUp) await refresh();
      } catch (err) {
        notify(errorText(err, "The change did not save."));
        await refresh();
      }
    },
    [data.archived, data.tasks, holdsUpACard, notify, refresh, setData, tracked, undeleteTask],
  );

  /* The card leaves the board at once and joins the archived list, so a search
     finds it and its panel stays open on the row that puts it back. */
  const archiveTask = useCallback<Store["archiveTask"]>(
    async (taskId) => {
      const at = new Date().toISOString();
      /* Read before the row leaves the list it is read from. */
      const holdsUp = holdsUpACard(taskId);
      setData((current) => {
        const task = current.tasks.find((t) => t.id === taskId);
        if (!task) return current;
        return {
          ...current,
          tasks: current.tasks.filter((t) => t.id !== taskId),
          archived: [
            ...current.archived,
            {
              id: task.id,
              number: task.number,
              key: task.key,
              title: task.title,
              position: task.position,
              archivedAt: at,
              /* By hand: a ship archives on the server, and the next read
                 says which release. */
              shippedIn: null,
            },
          ],
        };
      });
      await guarded(async () => {
        await tracked.post(`/api/tasks/${taskId}/archive`, {});
      });
      /* An archived task is over, whatever else the project calls over, so
         every card that was waiting on this one is free now. */
      if (holdsUp) await refresh();
    },
    [guarded, holdsUpACard, refresh, setData, tracked],
  );

  /*
   * This one waits for the board rather than drawing the answer itself. An
   * archived task is carried light, without the values and the counts a card
   * needs, and it returns to the rank it never lost — which only the server
   * knows. Taking it out of the archived list first would leave it in neither
   * list for a moment, and a task in neither list is a task that was removed,
   * which closes its panel.
   */
  const restoreTask = useCallback<Store["restoreTask"]>(
    async (taskId) =>
      guarded(async () => {
        await tracked.del(`/api/tasks/${taskId}/archive`);
        await refresh();
      }),
    [guarded, refresh, tracked],
  );

  /* How many cards went is the server's answer, because the sweep names a
     value and the board is only drawing part of the project. */
  const archiveColumn = useCallback<Store["archiveColumn"]>(
    async (propertyId, value) => {
      if (!propertyId) return 0;
      try {
        const res = await tracked.post<{ archived: number }>(`/api/projects/${projectId}/archive`, {
          propertyId,
          value,
        });
        await refresh();
        return res.archived;
      } catch (err) {
        notify(errorText(err, "The column did not archive."));
        await refresh();
        return 0;
      }
    },
    [notify, projectId, refresh, tracked],
  );

  const shipOption = useCallback<Store["shipOption"]>(
    async (optionId, rest, strays = false) => {
      try {
        const res = await tracked.post<ShipDone>(`/api/options/${optionId}/ship`, {
          rest,
          ...(strays ? { strays } : {}),
        });
        await refresh();
        return res;
      } catch (err) {
        notify(errorText(err, "The column did not ship."));
        await refresh();
        return null;
      }
    },
    [notify, refresh, tracked],
  );

  const controlRun = useCallback<Store["controlRun"]>(
    async (runId, control) => {
      let heard = false;
      try {
        await tracked.post(`/api/runs/${runId}/control`, { control });
        heard = true;
        await refresh();
      } catch (err) {
        notify(errorText(err, "The agent did not hear that."));
      }
      return heard;
    },
    [notify, refresh, tracked],
  );

  return {
    saysDone,
    createTask,
    undeleteTask,
    deleteTask,
    archiveTask,
    restoreTask,
    archiveColumn,
    shipOption,
    controlRun,
  };
}
