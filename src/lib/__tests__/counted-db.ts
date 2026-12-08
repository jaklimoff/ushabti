import { getTableName, is, Table } from "drizzle-orm";
import * as real from "@/test/db";

/*
 * `@/test/db` with every statement a transaction sends counted, so a test can
 * say a write's cost does not grow with the tasks it touches. A file says
 * `vi.mock("@/db", () => import("./counted-db"))`. A write is also counted by
 * its table, so a test can say how many batches went where.
 */
export const statements = {
  all: 0,
  writes: new Map<string, number>(),
  reset() {
    this.all = 0;
    this.writes.clear();
  },
  /** The statements of one kind on one table, as `insert activity_concerns`. */
  of(word: string) {
    return this.writes.get(word) ?? 0;
  },
};

const COUNTED = new Set(["select", "selectDistinct", "insert", "update", "delete", "execute"]);
const WRITES = new Set(["insert", "update", "delete"]);

function counted<T extends object>(tx: T): T {
  return new Proxy(tx, {
    get(target, key) {
      const value = Reflect.get(target, key);
      if (typeof value !== "function" || typeof key !== "string") return value;
      if (key === "transaction") {
        return (run: (inner: object) => Promise<unknown>, config?: unknown) =>
          value.call(target, (inner: object) => run(counted(inner)), config);
      }
      if (!COUNTED.has(key)) return value.bind(target);
      return (...args: unknown[]) => {
        statements.all += 1;
        if (WRITES.has(key) && is(args[0], Table)) {
          const word = `${key} ${getTableName(args[0])}`;
          statements.writes.set(word, statements.of(word) + 1);
        }
        return value.apply(target, args);
      };
    },
  });
}

export const db = new Proxy(real.db, {
  get(target, key) {
    const value = Reflect.get(target, key);
    if (key !== "transaction") return value;
    return (run: (tx: object) => Promise<unknown>, config?: unknown) =>
      (value as (r: (tx: object) => Promise<unknown>, c?: unknown) => Promise<unknown>)(
        (tx) => run(counted(tx)),
        config,
      );
  },
});

export const { pool, schema, BUSY_CLIENT } = real;
