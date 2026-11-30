import { rankBetween } from "./rank";

/**
 * The one order of the rows: the properties, and the parts a task has of its
 * own that somebody may move among them.
 *
 * A property carries its rank in `properties.position`. A built-in row has no
 * table of its own, so the project keeps its rank in `projects.row_ranks`, in
 * the same rank space, and only for a row somebody moved. A row that was
 * never moved keeps the place it always had: the key and the parent before
 * every other row, the rest after every other row. That is what lets a card
 * nobody arranged draw exactly as it did before the built-ins could move, and
 * what lets the key tell "nobody moved me" apart from "moved to the front".
 *
 * The title and the description have places of their own on a card, so they
 * are not in this order at all.
 */
export const MOVING_BUILTINS = [
  "_key",
  "_parent",
  "_checklist",
  "_parts",
  "_comments",
  "_created",
  "_updated",
] as const;

export type MovingBuiltin = (typeof MOVING_BUILTINS)[number];

/** The rows that stand before every other row until somebody moves them. */
const FRONT: readonly string[] = ["_key", "_parent"];

/** A built-in row's rank, for the rows somebody moved. */
export type RowRanks = Partial<Record<MovingBuiltin, string>>;

/** A row with a rank of its own: a property. */
export type Ranked = { id: string; position: string };

const RANK = /^[0-9A-Za-z]+$/;

export function isMovingBuiltin(id: string): id is MovingBuiltin {
  return (MOVING_BUILTINS as readonly string[]).includes(id);
}

/**
 * The stored ranks, made safe to read. An id the code no longer knows and a
 * rank that is not one are dropped, as a filter drops a rule it cannot read.
 */
export function readRowRanks(saved: unknown): RowRanks {
  if (typeof saved !== "object" || saved === null || Array.isArray(saved)) return {};
  const out: RowRanks = {};
  for (const [id, rank] of Object.entries(saved)) {
    if (isMovingBuiltin(id) && typeof rank === "string" && RANK.test(rank)) out[id] = rank;
  }
  return out;
}

function builtinIndex(id: string): number {
  return (MOVING_BUILTINS as readonly string[]).indexOf(id);
}

/**
 * Every moving row in its order. The properties keep the order they are given
 * in, which is their `position`. A built-in with a rank goes after every
 * property whose rank is not above its own, so on a tie the property comes
 * first, and two built-ins on one spot go by rank and then by their old order.
 */
export function rowOrder(properties: readonly Ranked[], ranks: RowRanks): string[] {
  const ranked = MOVING_BUILTINS.filter((id) => ranks[id] !== undefined).sort(
    (a, b) =>
      (ranks[a]! < ranks[b]! ? -1 : ranks[a]! > ranks[b]! ? 1 : 0) ||
      builtinIndex(a) - builtinIndex(b),
  );
  const out: string[] = MOVING_BUILTINS.filter(
    (id) => ranks[id] === undefined && FRONT.includes(id),
  );
  let next = 0;
  for (const property of properties) {
    while (next < ranked.length && ranks[ranked[next]]! < property.position) {
      out.push(ranked[next]);
      next += 1;
    }
    out.push(property.id);
  }
  out.push(...ranked.slice(next));
  out.push(...MOVING_BUILTINS.filter((id) => ranks[id] === undefined && !FRONT.includes(id)));
  return out;
}

/** What one move writes: the moved property's new rank, if it is one, and every built-in rank. */
export type MovePlan = {
  order: string[];
  property: Ranked | null;
  ranks: RowRanks;
};

/**
 * One row put after another, or at the front when `afterId` is null. The
 * answer is null when the move changes nothing, and it throws when either id
 * names no row, because a move that guessed would put the row somewhere
 * nobody asked for.
 *
 * A property gets one new rank between the properties it now sits between, so
 * a move writes one property row, as before. The built-ins are cheap to write,
 * so they are settled afterwards: any run of them that no longer fits between
 * its two properties is spread out again between them. That is also what
 * mends a tie, from whatever wrote it. A built-in that is still where it
 * always stood keeps no rank, so the key stays unmoved until somebody moves
 * it, or puts a row in front of it.
 */
export function planMove(
  properties: readonly Ranked[],
  ranks: RowRanks,
  id: string,
  afterId: string | null,
): MovePlan | null {
  const order = rowOrder(properties, ranks);
  if (!order.includes(id)) throw new Error(`No row ${id}.`);
  if (afterId !== null && !order.includes(afterId)) throw new Error(`No row ${afterId}.`);
  if (afterId === id) return null;

  const next = order.filter((row) => row !== id);
  next.splice(afterId === null ? 0 : next.indexOf(afterId) + 1, 0, id);
  if (next.every((row, i) => row === order[i])) return null;

  const position = new Map(properties.map((p) => [p.id, p.position]));
  let property: Ranked | null = null;
  if (position.has(id)) {
    const at = next.indexOf(id);
    const before = next
      .slice(0, at)
      .reverse()
      .find((row) => position.has(row));
    const after = next.slice(at + 1).find((row) => position.has(row));
    property = {
      id,
      position: rankBetween(
        before ? position.get(before) : null,
        after ? position.get(after) : null,
      ),
    };
    position.set(id, property.position);
  }

  return { order: next, property, ranks: settle(next, position, ranks, id) };
}

/**
 * The built-in ranks that make `order` read back as itself, changing as few
 * of them as it can. The leading rows that are front rows nobody moved, and
 * the trailing rows that are tail rows nobody moved, stay without a rank.
 */
function settle(
  order: string[],
  position: Map<string, string>,
  ranks: RowRanks,
  moved: string,
): RowRanks {
  const unmoved = (row: string) => row !== moved && isMovingBuiltin(row) && !ranks[row];
  let head = 0;
  while (head < order.length && unmoved(order[head]) && FRONT.includes(order[head])) head += 1;
  let tail = order.length;
  while (tail > head && unmoved(order[tail - 1]) && !FRONT.includes(order[tail - 1])) tail -= 1;

  const out: RowRanks = {};
  let lo: string | null = null;
  let run: MovingBuiltin[] = [];

  const place = (hi: string | null) => {
    const kept = run.map((row) => ranks[row]);
    const fits = kept.every(
      (rank, i) =>
        rank !== undefined &&
        (lo === null || rank > lo) &&
        (hi === null || rank < hi) &&
        (i === 0 || rank > kept[i - 1]!),
    );
    let last = lo;
    run.forEach((row, i) => {
      const rank = fits ? kept[i]! : rankBetween(last, hi);
      out[row] = rank;
      last = rank;
    });
    run = [];
  };

  for (let i = head; i < tail; i += 1) {
    const row = order[i];
    const rank = position.get(row);
    if (rank === undefined) {
      if (isMovingBuiltin(row)) run.push(row);
      continue;
    }
    place(rank);
    lo = rank;
  }
  place(null);
  return out;
}

/**
 * The rank of a property made now: straight after the last property, and so
 * before any built-in somebody put after it. Asking only the properties would
 * hand out the very rank a built-in already holds.
 */
export function rankForNewProperty(last: string | null, ranks: RowRanks): string {
  let hi: string | null = null;
  for (const rank of Object.values(ranks)) {
    if (rank === undefined || (last !== null && rank <= last)) continue;
    if (hi === null || rank < hi) hi = rank;
  }
  return rankBetween(last, hi);
}
