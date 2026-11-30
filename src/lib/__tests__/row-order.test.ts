import { describe, expect, it } from "vitest";
import { rankSequence } from "../rank";
import {
  MOVING_BUILTINS,
  planMove,
  rankForNewProperty,
  readRowRanks,
  rowOrder,
  type Ranked,
  type RowRanks,
} from "../row-order";

const TAIL = ["_checklist", "_parts", "_comments", "_created", "_updated"];

function props(...ids: string[]): Ranked[] {
  const ranks = rankSequence(ids.length);
  return ids.map((id, i) => ({ id, position: ranks[i] }));
}

/** What the server does with a plan: write it, and read the properties back in their order. */
function apply(list: Ranked[], plan: NonNullable<ReturnType<typeof planMove>>): Ranked[] {
  const next = list.map((p) => (p.id === plan.property?.id ? plan.property : p));
  return next.sort((a, b) => (a.position < b.position ? -1 : a.position > b.position ? 1 : 0));
}

describe("rowOrder", () => {
  it("puts the key and the parent first and the rest last while nobody moved them", () => {
    expect(rowOrder(props("a", "b"), {})).toEqual(["_key", "_parent", "a", "b", ...TAIL]);
  });

  it("puts a ranked built-in after every property that does not rank above it", () => {
    const list = props("a", "b", "c");
    expect(rowOrder(list, { _comments: list[1].position })).toEqual([
      "_key",
      "_parent",
      "a",
      "b",
      "_comments",
      "c",
      "_checklist",
      "_parts",
      "_created",
      "_updated",
    ]);
  });
});

describe("readRowRanks", () => {
  it("drops an id it does not know and a rank that is not one", () => {
    expect(
      readRowRanks({ _key: "V", _title: "a", nope: "b", _parts: 3, _comments: "a b" }),
    ).toEqual({ _key: "V" });
    expect(readRowRanks(null)).toEqual({});
    expect(readRowRanks(["V"])).toEqual({});
  });
});

describe("planMove", () => {
  it("leaves the key without a rank when another row moves", () => {
    const list = props("a", "b");
    const plan = planMove(list, {}, "_comments", "a")!;
    expect(plan.order).toEqual([
      "_key",
      "_parent",
      "a",
      "_comments",
      "b",
      "_checklist",
      "_parts",
      "_created",
      "_updated",
    ]);
    expect(Object.keys(plan.ranks)).toEqual(["_comments"]);
    expect(rowOrder(list, plan.ranks)).toEqual(plan.order);
  });

  it("gives the key a rank when it moves after a property", () => {
    const list = props("a", "b");
    const plan = planMove(list, {}, "_key", "a")!;
    expect(plan.ranks._key).toBeDefined();
    expect(plan.ranks._parent).toBeUndefined();
    expect(rowOrder(list, plan.ranks)).toEqual(plan.order);
  });

  it("ranks the front rows a row is put in front of", () => {
    const list = props("a");
    const plan = planMove(list, {}, "_comments", null)!;
    expect(plan.order.slice(0, 3)).toEqual(["_comments", "_key", "_parent"]);
    expect(rowOrder(list, plan.ranks)).toEqual(plan.order);
  });

  it("moves a property past a built-in and writes one property rank", () => {
    const list = props("a", "b");
    const first = planMove(list, {}, "_comments", "a")!;
    const plan = planMove(list, first.ranks, "b", "a")!;
    expect(plan.property?.id).toBe("b");
    expect(rowOrder(apply(list, plan), plan.ranks)).toEqual(plan.order);
    expect(plan.order.indexOf("b")).toBeLessThan(plan.order.indexOf("_comments"));
  });

  it("answers null for a move that changes nothing, and refuses a row that is not there", () => {
    const list = props("a");
    expect(planMove(list, {}, "a", "_parent")).toBeNull();
    expect(() => planMove(list, {}, "a", "gone")).toThrow();
    expect(() => planMove(list, {}, "gone", null)).toThrow();
  });

  it("mends a built-in that ties with a property", () => {
    const list = props("a", "b");
    const ranks: RowRanks = { _comments: list[0].position, _created: list[0].position };
    const plan = planMove(list, ranks, "_parts", "b")!;
    const all = [...list.map((p) => p.position), ...Object.values(plan.ranks)];
    expect(new Set(all).size).toBe(all.length);
    expect(rowOrder(list, plan.ranks)).toEqual(plan.order);
  });
});

describe("rankForNewProperty", () => {
  it("lands after the last property and before a built-in put after it", () => {
    const list = props("a", "b");
    const { ranks } = planMove(list, {}, "_comments", "b")!;
    const made = { id: "c", position: rankForNewProperty(list[1].position, ranks) };
    const order = rowOrder([...list, made], ranks);
    expect(order.indexOf("c")).toBe(order.indexOf("b") + 1);
    expect(order.indexOf("c")).toBeLessThan(order.indexOf("_comments"));
  });
});

/** A small deterministic generator, so a failure prints a seed that fails again. */
function random(seed: number) {
  let s = seed;
  return (n: number) => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return s % n;
  };
}

describe("random moves, creates and deletes", () => {
  it("never ties two ranks, and always reads back the order on screen", () => {
    for (let seed = 1; seed <= 200; seed += 1) {
      const pick = random(seed);
      let list = props("p0", "p1", "p2");
      let ranks: RowRanks = {};
      let made = 3;
      let order = rowOrder(list, ranks);

      for (let step = 0; step < 60; step += 1) {
        const roll = pick(10);
        if (roll < 7) {
          const id = order[pick(order.length)];
          const others = order.filter((row) => row !== id);
          const at = pick(others.length + 1);
          const afterId = at === others.length ? null : others[at];
          const plan = planMove(list, ranks, id, afterId);
          if (!plan) continue;
          list = apply(list, plan);
          ranks = plan.ranks;
          expect(rowOrder(list, ranks), `seed ${seed} step ${step}`).toEqual(plan.order);
        } else if (roll < 9) {
          const last = list.at(-1)?.position ?? null;
          const id = `p${made++}`;
          const before = rowOrder(list, ranks);
          list = [...list, { id, position: rankForNewProperty(last, ranks) }];
          const after = rowOrder(list, ranks);
          expect(
            after.filter((row) => row !== id),
            `seed ${seed} step ${step}`,
          ).toEqual(before);
          const lastId = before.filter((row) => list.some((p) => p.id === row)).at(-1);
          if (lastId) expect(after.indexOf(id)).toBe(after.indexOf(lastId) + 1);
        } else if (list.length > 1) {
          const gone = list[pick(list.length)].id;
          list = list.filter((p) => p.id !== gone);
        }
        order = rowOrder(list, ranks);
        const all = [...list.map((p) => p.position), ...Object.values(ranks)];
        expect(new Set(all).size, `seed ${seed} step ${step}`).toBe(all.length);
        expect([...order].sort()).toEqual([...list.map((p) => p.id), ...MOVING_BUILTINS].sort());
      }
    }
  });
});
