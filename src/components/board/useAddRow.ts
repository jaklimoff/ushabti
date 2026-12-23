"use client";

import { useMemo, useState } from "react";
import { seedNote, seedValues } from "@/lib/filters";
import type { TaskDTO } from "@/lib/types";
import { keptSeeds, startsWith } from "@/lib/when";
import { useBoard } from "./store";
import { useOpenWhenStill } from "./useOpenWhenStill";

/**
 * The composer of a view with no columns, a list or a timeline: what a new
 * row is seeded with, the note that says so, and the write.
 *
 * Nothing else decides the grouping property, so the filter answers for it
 * too. Without the null the row is written and hidden in the same breath,
 * with nothing on screen to say why. A Tasks rule seeds a task that is still
 * here, and says it by its key. Both are worked out again only when what they
 * read changes, not on every hover, drag or resize that draws the canvas.
 *
 * The row goes after the last row a person can see, `afterId`: the global
 * bottom is somewhere else entirely once a filter is on.
 */
export function useAddRow(
  selectedTaskId: string | null,
  onOpenTask: (task: TaskDTO | null) => void,
) {
  const { data, filters, createTask, user } = useBoard();
  const openWhenStill = useOpenWhenStill(selectedTaskId, onOpenTask);
  const [composing, setComposing] = useState(false);

  const named = useMemo(() => [...data.tasks, ...data.archived], [data.tasks, data.archived]);
  const seed = useMemo(
    () =>
      keptSeeds(
        seedValues(filters, data.properties, null, user.id, data.today, data.members, named),
        {},
        data.project.typeBy,
        data.properties,
      ),
    [filters, data.properties, user.id, data.today, data.members, named, data.project.typeBy],
  );
  const addNote = useMemo(
    () =>
      seedNote(
        seed,
        data.properties,
        data.members,
        startsWith(data.project.typeBy, seed, data.properties),
        named,
      ),
    [seed, data.properties, data.members, data.project.typeBy, named],
  );

  async function commit(title: string, afterId: string | null) {
    setComposing(false);
    if (!title) return;
    const opens = openWhenStill();
    const task = await createTask({ title, values: seed, afterId, atTop: false });
    opens(task);
  }

  return { composing, setComposing, addNote, commit };
}
