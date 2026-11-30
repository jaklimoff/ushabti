import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/db", () => import("@/test/db"));
vi.mock("next/headers", () => import("@/test/headers"));

const { api, board, ok, person, project } = await import("@/test/route");
const { rowOrder } = await import("@/lib/row-order");

/*
 * The one order of the rows, as the server keeps it: a built-in moves among
 * the properties, a property made later never shares a rank with one, and
 * the old property move still lands where the order says.
 */

type Board = {
  properties: { id: string; name: string; position: string }[];
  rowRanks: Record<string, string>;
};

async function start() {
  const owner = await person("Rowan Order");
  const p = await project(owner);
  const me = api(owner);
  const read = async () => (await board(owner, p.id)) as Board;
  const order = async () => {
    const b = await read();
    return rowOrder(b.properties, b.rowRanks).map(
      (id) => b.properties.find((x) => x.id === id)?.name ?? id,
    );
  };
  return { p, me, read, order };
}

describe("the row order", () => {
  it("moves a built-in among the properties and keeps it there", async () => {
    const { p, me, read, order } = await start();
    const [first] = (await read()).properties;
    const res = await ok<{ rowRanks: Record<string, string> }>(
      me.post(`/api/projects/${p.id}/row-order`, { id: "_comments", afterId: first.id }),
    );
    expect(Object.keys(res.rowRanks)).toEqual(["_comments"]);
    const names = await order();
    expect(names.indexOf("_comments")).toBe(names.indexOf(first.name) + 1);
    expect(names.slice(0, 2)).toEqual(["_key", "_parent"]);
  });

  it("puts a new property after the last one, never on a built-in's rank", async () => {
    const { p, me, read, order } = await start();
    const last = (await read()).properties.at(-1)!;
    await ok(me.post(`/api/projects/${p.id}/row-order`, { id: "_created", afterId: last.id }));
    await ok(me.post(`/api/projects/${p.id}/properties`, { name: "Area", type: "text" }));

    const b = await read();
    const ranks = [...b.properties.map((x) => x.position), ...Object.values(b.rowRanks)];
    expect(new Set(ranks).size).toBe(ranks.length);
    const names = await order();
    expect(names.indexOf("Area")).toBe(names.indexOf(last.name) + 1);
    expect(names.indexOf("Area")).toBeLessThan(names.indexOf("_created"));
  });

  it("moves a property past a built-in through the old PATCH as well", async () => {
    const { p, me, read, order } = await start();
    const [a, b] = (await read()).properties;
    await ok(me.post(`/api/projects/${p.id}/row-order`, { id: "_checklist", afterId: a.id }));
    await ok(me.patch(`/api/properties/${a.id}`, { afterId: "_checklist" }));
    const names = await order();
    expect(names.indexOf(a.name)).toBe(names.indexOf("_checklist") + 1);
    expect(names.indexOf(a.name)).toBeLessThan(names.indexOf(b.name));
  });

  it("refuses a row that is not in the order", async () => {
    const { p, me } = await start();
    for (const body of [
      { id: "_title", afterId: null },
      { id: "_comments", afterId: "nothing" },
      { id: 3, afterId: null },
    ]) {
      const res = await me.post(`/api/projects/${p.id}/row-order`, body);
      expect(res.status).toBe(400);
    }
  });
});
