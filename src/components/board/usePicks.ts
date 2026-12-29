"use client";

import { useCallback, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { batchesSaid, changed, inBatches } from "@/lib/bulk";
import type { TaskDTO, TaskValue } from "@/lib/types";
import { withoutHidden } from "@/lib/when";
import type { BoardWrites, Store } from "./store-types";

/** The cards picked by hand, and every way to pick one or put it back. */
export function usePicks() {
  /* What is picked belongs to the board on screen, so moving to another view
     ends it. The ids are kept as they were picked, and what the view draws is
     worked out below. */
  const [pickedRaw, setPickedRaw] = useState<string[]>([]);
  /* The card the next range is measured from: the last one picked by hand. */
  const anchor = useRef<string | null>(null);

  const togglePick = useCallback<Store["togglePick"]>((taskId) => {
    anchor.current = taskId;
    setPickedRaw((current) =>
      current.includes(taskId) ? current.filter((id) => id !== taskId) : [...current, taskId],
    );
  }, []);

  const pickTo = useCallback<Store["pickTo"]>((taskId, columnTaskIds, openTaskId) => {
    /* A plain click opens a task and sets no anchor, so the open task stands
       in. Not the board cursor: it falls back to the first card, and a
       Shift-click with nothing open would pick a run from the top. */
    const start = anchor.current ?? openTaskId;
    const from = start ? columnTaskIds.indexOf(start) : -1;
    const to = columnTaskIds.indexOf(taskId);
    /* The last pick is in another column, or gone. A run across two columns
       is two runs, so this picks the one card and starts again from it. */
    if (from < 0 || to < 0) {
      anchor.current = taskId;
      setPickedRaw((current) => (current.includes(taskId) ? current : [...current, taskId]));
      return;
    }
    /* The anchor stays where it is, so a second Shift-click measures the run
       from the same card rather than from the end of the last one. */
    const run = columnTaskIds.slice(Math.min(from, to), Math.max(from, to) + 1);
    setPickedRaw((current) => [...current, ...run.filter((id) => !current.includes(id))]);
  }, []);

  const clearPicks = useCallback<Store["clearPicks"]>(() => {
    anchor.current = null;
    setPickedRaw([]);
  }, []);

  const unpick = useCallback<Store["unpick"]>((taskIds) => {
    if (taskIds.length === 0) return;
    const gone = new Set(taskIds);
    if (anchor.current && gone.has(anchor.current)) anchor.current = null;
    setPickedRaw((current) =>
      current.some((id) => gone.has(id)) ? current.filter((id) => !gone.has(id)) : current,
    );
  }, []);

  return { pickedRaw, setPickedRaw, togglePick, pickTo, clearPicks, unpick };
}

/** The picks this view draws. */
export function usePickedHere(pickedRaw: string[], drawnTasks: TaskDTO[]) {
  /*
   * Only what the view draws. Everything that counts the picks, writes them or
   * says how many there are reads this one answer, so the bar, the border on
   * the card and the ids the route is sent can never disagree — exactly as
   * `visibleTasks` is the one answer about the cards themselves.
   */
  const pickedHere = useMemo(() => {
    if (pickedRaw.length === 0) return pickedRaw;
    const drawn = new Set(drawnTasks.map((t) => t.id));
    return pickedRaw.filter((id) => drawn.has(id));
  }, [pickedRaw, drawnTasks]);

  const pickedSet = useMemo(() => new Set(pickedHere), [pickedHere]);
  const isPicked = useCallback<Store["isPicked"]>((taskId) => pickedSet.has(taskId), [pickedSet]);

  return { pickedHere, isPicked };
}

/** The two writes that go to every picked task at once. */
export function usePickedActions(
  { projectId, setData, tracked, refresh, notify }: BoardWrites,
  {
    pickedHere,
    setPickedRaw,
    clearPicks,
    saysDone,
  }: {
    pickedHere: string[];
    setPickedRaw: Dispatch<SetStateAction<string[]>>;
    clearPicks: () => void;
    saysDone: (propertyId: string) => boolean;
  },
) {
  /*
   * One call, not one for each card. Ten calls coerce the value ten times,
   * ring the doorbell ten times, and can stop halfway with nothing on screen
   * saying where. A pick past the route's ceiling goes as a few calls in a
   * row, and if one is refused the toast says how far it got. The cards move
   * at once and the refresh puts back what was refused, like every other
   * write here.
   *
   * The picks stand afterwards. Setting a second property on the same cards is
   * the next thing a person does, and clearing them would take it away.
   */
  const setPickedValue = useCallback<Store["setPickedValue"]>(
    async (propertyId, value, change) => {
      const ids = pickedHere;
      if (ids.length === 0) return;
      const wanted = new Set(ids);
      const next = (had: TaskValue) =>
        change && typeof value === "string" ? changed(had, change, value) : value;
      setData((current) => ({
        ...current,
        tasks: current.tasks.map((t) =>
          wanted.has(t.id)
            ? {
                ...t,
                values: withoutHidden(
                  { ...t.values, [propertyId]: next(t.values[propertyId] ?? null) },
                  current.properties,
                ),
              }
            : t,
        ),
      }));
      const run = await inBatches(ids, async (batch) => {
        await tracked.post(`/api/projects/${projectId}/tasks/values`, {
          taskIds: batch,
          propertyId,
          value,
          ...(change ? { change } : {}),
        });
        return batch.length;
      });
      if (run.said !== null) {
        notify(batchesSaid("Set", ids.length, run));
        await refresh();
        return;
      }
      if (saysDone(propertyId)) await refresh();
    },
    [notify, pickedHere, projectId, refresh, saysDone, setData, tracked],
  );

  /*
   * One call, not one for each card, for the same reason a bulk set is one,
   * and a few in a row past the ceiling.
   *
   * The pick ends on the answer and not before it. A refusal — a task somebody
   * else deleted a moment ago, a socket that dropped — leaves picked what did
   * not go, so the toast is the whole of what went wrong and nobody has to
   * pick twenty cards again to try it. Once it goes through the pick ends,
   * unlike a set: the cards are off the board, so a bar still counting them
   * would count what nobody can see. The count is the server's, because it
   * archives only what was still live.
   */
  const archivePicked = useCallback<Store["archivePicked"]>(async () => {
    const ids = pickedHere;
    if (ids.length === 0) return 0;
    const run = await inBatches(ids, async (batch) => {
      const res = await tracked.post<{ archived: number }>(`/api/projects/${projectId}/archive`, {
        taskIds: batch,
      });
      return res.archived;
    });
    if (run.said === null) {
      clearPicks();
      await refresh();
      return run.count;
    }
    /* What went is off the board, so only what did not stays picked. The
       toast gives both counts, so the answer is none: a second toast saying
       "Archived 200 tasks." would cover the one that says what failed. */
    const left = new Set(run.left);
    setPickedRaw((current) => current.filter((id) => left.has(id)));
    notify(batchesSaid("Archived", ids.length, run));
    await refresh();
    return 0;
  }, [clearPicks, notify, pickedHere, projectId, refresh, setPickedRaw, tracked]);

  return { setPickedValue, archivePicked };
}
