import { eq } from "drizzle-orm";
import { projects, properties } from "@/db/schema";
import { HttpError } from "./auth";
import { byPos } from "./order";
import type { Tx } from "./queries";
import {
  planMove,
  rankForNewProperty,
  readRowRanks,
  type MovePlan,
  type RowRanks,
} from "./row-order";

/*
 * The writes of the one order. Every one of them runs under the project lock,
 * because a rank is made from what its neighbours hold at that moment, and
 * every one asks the properties and the built-in ranks together: a writer
 * that read only the properties would hand out a rank a built-in holds.
 */

export async function rowRanksIn(tx: Tx, projectId: string): Promise<RowRanks> {
  const [row] = await tx
    .select({ rowRanks: projects.rowRanks })
    .from(projects)
    .where(eq(projects.id, projectId))
    .limit(1);
  return readRowRanks(row?.rowRanks);
}

/** The rank of a property made now, after the last one there is. */
export async function newPropertyRank(
  tx: Tx,
  projectId: string,
  last: string | null,
): Promise<string> {
  return rankForNewProperty(last, await rowRanksIn(tx, projectId));
}

/**
 * One row of the order put after another, or at the front for null. It
 * writes the moved property's rank, if a property moved, and the built-in
 * ranks when they changed. Null when the move changed nothing.
 */
export async function moveRow(
  tx: Tx,
  projectId: string,
  id: string,
  afterId: string | null,
): Promise<MovePlan | null> {
  const list = await tx
    .select({ id: properties.id, position: properties.position })
    .from(properties)
    .where(eq(properties.projectId, projectId))
    .orderBy(byPos(properties.position));
  const ranks = await rowRanksIn(tx, projectId);

  let plan: MovePlan | null;
  try {
    plan = planMove(list, ranks, id, afterId);
  } catch {
    throw new HttpError(400, "That row is not in this project's order.");
  }
  if (!plan) return null;

  if (plan.property) {
    await tx
      .update(properties)
      .set({ position: plan.property.position })
      .where(eq(properties.id, plan.property.id));
  }
  if (!sameRanks(plan.ranks, ranks)) {
    await tx.update(projects).set({ rowRanks: plan.ranks }).where(eq(projects.id, projectId));
  }
  return plan;
}

function sameRanks(a: RowRanks, b: RowRanks): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof RowRanks>;
  return [...keys].every((key) => a[key] === b[key]);
}
