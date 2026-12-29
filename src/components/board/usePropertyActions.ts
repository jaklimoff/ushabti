"use client";

import { useCallback } from "react";
import { errorText } from "@/lib/error-text";
import { landedAfter } from "@/lib/landed";
import { patchedProperty } from "@/lib/property-patch";
import { planMove, rowOrder, type MovePlan, type Ranked, type RowRanks } from "@/lib/row-order";
import type { BoardData, PropertyDTO } from "@/lib/types";
import { readWhens, withoutHidden } from "@/lib/when";
import type { BoardWrites, Store } from "./store-types";

/** The properties of the project, their options, and the order of the rows. */
export function usePropertyActions(
  data: BoardData,
  { projectId, setData, tracked, guarded, refresh, notify }: BoardWrites,
) {
  const addOption = useCallback<Store["addOption"]>(
    async (propertyId, name, dates) => {
      try {
        const { option } = await tracked.post<{ option: PropertyDTO["options"][number] }>(
          `/api/properties/${propertyId}/options`,
          { name, ...dates },
        );
        setData((current) => ({
          ...current,
          properties: current.properties.map((p) =>
            p.id === propertyId ? { ...p, options: [...p.options, option] } : p,
          ),
        }));
        return option.id;
      } catch (err) {
        notify(errorText(err, "The option did not save."));
        return null;
      }
    },
    [notify, setData, tracked],
  );

  const patchOption = useCallback<Store["patchOption"]>(
    async (optionId, patch) => {
      const { afterId: _afterId, ...shown } = patch;
      if (Object.keys(shown).length) {
        setData((current) => ({
          ...current,
          properties: current.properties.map((p) => ({
            ...p,
            options: p.options.map((o) => (o.id === optionId ? { ...o, ...shown } : o)),
          })),
        }));
      }
      await guarded(async () => {
        await tracked.patch(`/api/options/${optionId}`, patch);
        if (patch.afterId !== undefined) await refresh();
      });
    },
    [guarded, refresh, setData, tracked],
  );

  /* The order shows at once, in Settings and in every column grouped by the
     property, because both read the one list of options. */
  const moveOption = useCallback<Store["moveOption"]>(
    async (optionId, overId) => {
      const property = data.properties.find((p) => p.options.some((o) => o.id === optionId));
      if (!property) return;
      const landed = landedAfter(property.options, optionId, overId);
      if (!landed) return;

      setData((current) => ({
        ...current,
        properties: current.properties.map((p) =>
          p.id === property.id ? { ...p, options: landed.ordered } : p,
        ),
      }));
      await patchOption(optionId, { afterId: landed.afterId });
    },
    [data.properties, patchOption, setData],
  );

  const deleteOption = useCallback<Store["deleteOption"]>(
    async (optionId) => {
      await guarded(async () => {
        await tracked.del(`/api/options/${optionId}`);
        await refresh();
      });
    },
    [guarded, refresh, tracked],
  );

  const addProperty = useCallback<Store["addProperty"]>(
    (name, type, options) =>
      guarded(async () => {
        await tracked.post(`/api/projects/${projectId}/properties`, { name, type, options });
        await refresh();
      }),
    [guarded, projectId, refresh, tracked],
  );

  const patchProperty = useCallback<Store["patchProperty"]>(
    async (propertyId, patch) => {
      setData((current) => {
        const properties = current.properties.map((p) =>
          p.id === propertyId ? patchedProperty(p, patch) : p,
        );
        if (patch.when === undefined) return { ...current, properties };
        /* A rule takes away the values it hides, as the server does. */
        const read = readWhens(properties);
        return {
          ...current,
          properties: read,
          tasks: current.tasks.map((t) => ({ ...t, values: withoutHidden(t.values, read) })),
        };
      });
      await guarded(async () => {
        await tracked.patch(`/api/properties/${propertyId}`, patch);
        /* The copy above reads rules the server already read, so a rule a
           circle switched off stays off here even when this write frees it.
           The server's rules and values are the answer. */
        if (patch.when !== undefined) await refresh();
      });
    },
    [guarded, refresh, setData, tracked],
  );

  /*
   * Moving a property six rows used to be six clicks and six whole-board
   * refetches, with the page visibly reloading under the hand doing it. The
   * order is ours to guess, with the same `planMove` the route runs, and the
   * route answers what it wrote, so the ranks here are never left stale: a
   * built-in sits among the properties by rank, and an old rank would draw
   * it on the wrong side of the property that moved.
   */
  const moveRow = useCallback<Store["moveRow"]>(
    async (id, overId) => {
      const order = rowOrder(data.properties, data.rowRanks).map((row) => ({ id: row }));
      const landed = landedAfter(order, id, overId);
      if (!landed) return;
      let plan: MovePlan | null;
      try {
        plan = planMove(data.properties, data.rowRanks, id, landed.afterId);
      } catch {
        return;
      }
      if (!plan) return;
      const guess = plan;

      setData((current) => ({
        ...current,
        properties: placed(current.properties, guess.property),
        rowRanks: guess.ranks,
      }));
      await guarded(async () => {
        const res = await tracked.post<{ property: Ranked | null; rowRanks: RowRanks | null }>(
          `/api/projects/${data.project.id}/row-order`,
          { id, afterId: landed.afterId },
        );
        setData((current) => ({
          ...current,
          properties: placed(current.properties, res.property),
          rowRanks: res.rowRanks ?? current.rowRanks,
        }));
      });
    },
    [data.project.id, data.properties, data.rowRanks, guarded, setData, tracked],
  );

  const deleteProperty = useCallback<Store["deleteProperty"]>(
    async (propertyId) => {
      await guarded(async () => {
        await tracked.del(`/api/properties/${propertyId}`);
        await refresh();
      });
    },
    [guarded, refresh, tracked],
  );

  return {
    addOption,
    patchOption,
    moveOption,
    deleteOption,
    addProperty,
    patchProperty,
    moveRow,
    deleteProperty,
  };
}

/** The config with a reverse name put on, or taken off, as the route does. */
/** The properties with one of them at its new rank, in their order again. */
function placed(list: PropertyDTO[], moved: Ranked | null): PropertyDTO[] {
  if (!moved) return list;
  return list
    .map((p) => (p.id === moved.id ? { ...p, position: moved.position } : p))
    .sort((a, b) => (a.position < b.position ? -1 : a.position > b.position ? 1 : 0));
}
