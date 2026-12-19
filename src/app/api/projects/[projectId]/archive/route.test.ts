import { beforeEach, describe, expect, it, vi } from "vitest";

/* The archive route, with the database put aside: what is under test is which
   connection each query takes. A query through the pool while the transaction
   is open waits for a second connection, and a busy pool hands it none. */

const P1 = "00000000-0000-4000-8000-000000000001";
const P2 = "00000000-0000-4000-8000-000000000002";
const PROP = "00000000-0000-4000-8000-0000000000a1";
const T1 = "00000000-0000-4000-8000-0000000000b1";
const T2 = "00000000-0000-4000-8000-0000000000b2";

const state = {
  inTx: false,
  /** Each query, named by the connection it took. */
  queries: [] as string[],
  property: null as null | { id: string; projectId: string; name: string; type: string },
  column: [] as { id: string; value: unknown }[],
};

vi.mock("server-only", () => ({}));
vi.mock("@/db", () => {
  /* A chain that answers whatever its last step was asked for. */
  const chain = (who: "pool" | "tx") => {
    const c: Record<string, unknown> = {};
    const step = () => c;
    for (const name of ["from", "where", "leftJoin", "set"]) c[name] = step;
    c.limit = async () => (state.property ? [state.property] : []);
    c.returning = async () => state.column.map(({ id }) => ({ id }));
    c.then = (done: (v: unknown) => unknown) => Promise.resolve(state.column).then(done);
    return () => {
      state.queries.push(state.inTx && who === "pool" ? "pool in tx" : who);
      return c;
    };
  };
  const tx = { select: chain("tx"), update: chain("tx") };
  return {
    db: {
      select: chain("pool"),
      update: chain("pool"),
      transaction: async (run: (tx: unknown) => Promise<unknown>) => {
        state.inTx = true;
        try {
          return await run(tx);
        } finally {
          state.inTx = false;
        }
      },
    },
  };
});
vi.mock("@/lib/api", async () => {
  const real = await vi.importActual<typeof import("@/lib/api")>("@/lib/api");
  return {
    ...real,
    guard: async () => ({ user: { id: "u-1", kind: "human" }, membership: {} }),
    broadcast: async () => {},
  };
});
vi.mock("@/lib/hidden", () => ({ lockTasks: async () => {} }));
vi.mock("@/lib/activity", () => ({ logActivityIn: async () => async () => {} }));

const { POST } = await import("./route");

function archive(input: unknown) {
  return POST(
    new Request(`http://localhost/api/projects/${P1}/archive`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    }),
    { params: Promise.resolve({ projectId: P1 }) },
  );
}

beforeEach(() => {
  state.inTx = false;
  state.queries = [];
  state.property = { id: PROP, projectId: P1, name: "Status", type: "text" };
  state.column = [
    { id: T1, value: null },
    { id: T2, value: null },
  ];
});

describe("archiving a column", () => {
  it("makes no query through the shared pool inside its transaction", async () => {
    const res = await archive({ propertyId: PROP, value: null });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ archived: 2 });
    expect(state.queries).toContain("tx");
    expect(state.queries).not.toContain("pool in tx");
  });

  it("answers 400 for a property of another project", async () => {
    state.property = { id: PROP, projectId: P2, name: "Status", type: "text" };
    const res = await archive({ propertyId: PROP, value: null });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "That property is not in this project." });
    expect(state.queries).not.toContain("tx");
  });

  it("answers 404 for a property that is gone", async () => {
    state.property = null;
    const res = await archive({ propertyId: PROP, value: null });
    expect(res.status).toBe(404);
  });
});
