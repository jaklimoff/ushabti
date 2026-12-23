import { describe, expect, it, vi } from "vitest";
import { projects, propertyOptions, tasks, taskValues } from "@/db/schema";

/* A ship with the database put aside: what is under test is the order of
   the lock and the read of what is over. A task reopened while the ship
   waits for its lock commits before the ship holds it, so a read taken
   after the lock sees it open and a read taken before sees it done. */

const PROJECT = "00000000-0000-4000-8000-000000000001";
const RELEASE = "00000000-0000-4000-8000-0000000000a1";
const STATUS = "00000000-0000-4000-8000-0000000000a2";
const V1 = "00000000-0000-4000-8000-0000000000c1";
const DONE = "00000000-0000-4000-8000-0000000000c2";
const DOING = "00000000-0000-4000-8000-0000000000c3";
const T1 = "00000000-0000-4000-8000-0000000000b1";

const state = { locked: false, steps: [] as string[] };

vi.mock("server-only", () => ({}));
vi.mock("./task-locks", () => ({
  lockTasks: async (_tx: unknown, ids: string[]) => {
    state.steps.push(`lock ${ids.join(",")}`);
    /* The reopen was waiting on nothing; the ship waited on it. */
    state.locked = true;
  },
}));
vi.mock("./hidden", () => ({ dropHidden: async () => ({ dropped: [], ring: async () => {} }) }));
vi.mock("./queries", () => ({ loadProperties: async () => [] }));
vi.mock("./links", async () => {
  const real = await vi.importActual<typeof import("./links")>("./links");
  return {
    ...real,
    readDoneWhen: () => ({ propertyId: STATUS, optionIds: [DONE] }),
  };
});

/* A chain that answers by the table it was asked of and how it ended. */
function query(kind: string) {
  let table: unknown = null;
  let joined = false;
  let limited = false;
  const answer = (): unknown[] => {
    if (kind !== "select") return [];
    if (table === propertyOptions && limited) {
      return [
        {
          name: "v1",
          targetAt: "2026-12-01",
          shippedAt: null,
          type: "select",
          config: { dated: true },
          property: "Release",
        },
      ];
    }
    if (table === propertyOptions) {
      return [
        {
          id: V1,
          name: "v1",
          color: "#000",
          position: "a",
          startAt: null,
          targetAt: "2026-12-01",
          shippedAt: null,
        },
      ];
    }
    if (table === projects) return [{ doneWhen: {}, timeZone: "UTC" }];
    if (table === tasks && joined) return [{ id: T1 }];
    if (table === taskValues) {
      state.steps.push("read over");
      return [{ taskId: T1, value: state.locked ? DOING : DONE }];
    }
    return [];
  };
  const c: Record<string, unknown> = {};
  const step = () => c;
  for (const name of ["where", "orderBy", "set", "values", "onConflictDoUpdate", "returning"]) {
    c[name] = step;
  }
  c.from = (t: unknown) => ((table = t), c);
  c.innerJoin = () => ((joined = true), c);
  c.limit = () => ((limited = true), c);
  c.then = (done: (v: unknown) => unknown, fail: (e: unknown) => unknown) =>
    Promise.resolve(answer()).then(done, fail);
  return c;
}

const tx = {
  select: () => query("select"),
  insert: () => query("insert"),
  update: () => query("update"),
};

const { shipOptionIn } = await import("./ship-option");

describe("shipping a release", () => {
  it("reads what is over only once it holds the locks", async () => {
    const { answer } = await shipOptionIn(tx as never, {
      projectId: PROJECT,
      propertyId: RELEASE,
      optionId: V1,
      rest: "leave",
      actorId: "u-1",
    });

    expect(state.steps).toEqual([`lock ${T1}`, "read over"]);
    /* Reopened before the ship held it, so it stays on the board. */
    expect(answer.archived).toBe(0);
  });
});
