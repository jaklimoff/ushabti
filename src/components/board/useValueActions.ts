"use client";

import { useCallback, useRef } from "react";
import { rankBetween } from "@/lib/rank";
import type { ArchivedTaskDTO, TaskDTO } from "@/lib/types";
import { withoutHidden } from "@/lib/when";
import type { BoardWrites, Store } from "./store-types";

/** The parts of a task patch that an archived task still carries. */
function archivedPart(patch: Partial<TaskDTO>): Partial<ArchivedTaskDTO> {
  const next: Partial<ArchivedTaskDTO> = {};
  if (patch.title !== undefined) next.title = patch.title;
  if (patch.position !== undefined) next.position = patch.position;
  return next;
}

/** What one task holds: its place, its values, its links and its counts. */
export function useValueActions(
  { setData, tracked, line, guarded, refresh }: BoardWrites,
  saysDone: (propertyId: string) => boolean,
) {
  /* The newest move of each task. An earlier move's answer must not put the
     card back while a later one waits. */
  const moves = useRef(new Map<string, number>());

  /*
   * Both lists, because a title and a description are the two things an
   * archived task still carries — and the search row draws them. A tab skips
   * its own broadcast, so nothing else would correct a rename made here.
   */
  const patchLocalTask = useCallback(
    (taskId: string, patch: Partial<TaskDTO>) => {
      setData((current) => ({
        ...current,
        tasks: current.tasks.map((t) => (t.id === taskId ? { ...t, ...patch } : t)),
        archived: current.archived.map((t) =>
          t.id === taskId ? { ...t, ...archivedPart(patch) } : t,
        ),
      }));
    },
    [setData],
  );

  const moveTask = useCallback<Store["moveTask"]>(
    async ({ taskId, beforeId, afterId, values }) => {
      setData((current) => {
        const ordered = [...current.tasks].sort((a, b) => (a.position < b.position ? -1 : 1));
        const others = ordered.filter((t) => t.id !== taskId);
        let lower: string | null = null;
        let upper: string | null = null;
        if (beforeId) {
          const i = others.findIndex((t) => t.id === beforeId);
          if (i >= 0) {
            lower = others[i - 1]?.position ?? null;
            upper = others[i].position;
          }
        } else if (afterId) {
          const i = others.findIndex((t) => t.id === afterId);
          if (i >= 0) {
            lower = others[i].position;
            upper = others[i + 1]?.position ?? null;
          }
        } else {
          lower = others.at(-1)?.position ?? null;
        }
        const position = rankBetween(lower, upper);
        return {
          ...current,
          tasks: current.tasks.map((t) =>
            t.id === taskId
              ? {
                  ...t,
                  position,
                  values: withoutHidden({ ...t.values, ...(values ?? {}) }, current.properties),
                }
              : t,
          ),
        };
      });

      const move = (moves.current.get(taskId) ?? 0) + 1;
      moves.current.set(taskId, move);
      await guarded(async () => {
        const body = { beforeId, afterId, values: values ?? {} };
        const res = await line.run(taskId, {
          send: (keepalive) =>
            tracked.post<{ position: string }>(`/api/tasks/${taskId}/move`, body, { keepalive }),
          leaves: true,
        });
        if (moves.current.get(taskId) === move) patchLocalTask(taskId, { position: res.position });
      });
      /* A card carried into another column writes that column's value, which
         may be the one the project calls done. */
      if (Object.keys(values ?? {}).some(saysDone)) await refresh();
    },
    [guarded, line, patchLocalTask, refresh, saysDone, setData, tracked],
  );

  const setValue = useCallback<Store["setValue"]>(
    async (taskId, propertyId, value) => {
      setData((current) => ({
        ...current,
        tasks: current.tasks.map((t) =>
          t.id === taskId
            ? {
                ...t,
                values: withoutHidden({ ...t.values, [propertyId]: value }, current.properties),
              }
            : t,
        ),
      }));
      const saved = await guarded(async () => {
        await line.run(taskId, {
          send: (keepalive) =>
            tracked.put(`/api/tasks/${taskId}/values/${propertyId}`, { value }, { keepalive }),
          slot: propertyId,
          leaves: true,
        });
      });
      if (saved && saysDone(propertyId)) await refresh();
      return saved;
    },
    [guarded, line, refresh, saysDone, setData, tracked],
  );

  const linkBlocker = useCallback<Store["linkBlocker"]>(
    async (waitsId, blockerId, on) => {
      if (on) await tracked.post(`/api/tasks/${waitsId}/blockers`, { blockerId });
      else await tracked.del(`/api/tasks/${waitsId}/blockers/${blockerId}`);
      /* What a card waits on is worked out on the server, so the board is
         read again rather than patched here. */
      await refresh();
    },
    [refresh, tracked],
  );

  /* How many parts a parent has done is worked out on the server, as the
     chain is, so the board is read again rather than patched here. The panel
     reads its own lists afresh after it. */
  const linkParent = useCallback<Store["linkParent"]>(
    async (childId, parentId) => {
      if (!parentId) {
        await tracked.del(`/api/tasks/${childId}/parent`);
        await refresh();
        return null;
      }
      const res = await tracked.put<{ left?: string | null }>(`/api/tasks/${childId}/parent`, {
        parentId,
      });
      await refresh();
      return res.left ?? null;
    },
    [refresh, tracked],
  );

  /* Only the live list: an archived task carries no counts to go stale. */
  const syncTaskCounts = useCallback<Store["syncTaskCounts"]>(
    (taskId, counts) => {
      setData((current) => {
        const task = current.tasks.find((t) => t.id === taskId);
        if (
          !task ||
          (task.checklistTotal === counts.checklistTotal &&
            task.checklistDone === counts.checklistDone &&
            task.commentCount === counts.commentCount)
        ) {
          return current;
        }
        return {
          ...current,
          tasks: current.tasks.map((t) => (t.id === taskId ? { ...t, ...counts } : t)),
        };
      });
    },
    [setData],
  );

  return { moveTask, setValue, linkBlocker, linkParent, syncTaskCounts };
}
