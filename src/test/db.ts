import { AsyncLocalStorage } from "node:async_hooks";
import { PGlite, type Transaction } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "@/db/schema";

/**
 * `@/db` for a route test: Postgres compiled to WebAssembly, in this process,
 * with every migration in `drizzle/` applied. The rows are faked in the sense
 * that they live in memory and die with the file; the SQL that reads them is
 * the server's own, so a route answers here as it does on the board.
 *
 * A test file says `vi.mock("@/db", () => import("@/test/db"))`.
 */
const client = new PGlite();
const real = drizzle(client, { schema });
await migrate(real, { migrationsFolder: "./drizzle" });

/*
 * PGlite is one connection. A route that reads through `db` while it holds a
 * transaction takes a second connection from the pool on the server, and here
 * would wait for its own transaction for ever. So a query made inside a
 * transaction's callback runs in that transaction. It then sees the rows the
 * transaction wrote, which the server's second connection would not; no
 * route reads a row it has just written in order to miss it.
 */
const open = new AsyncLocalStorage<{ tx: typeof real; loose: typeof real }>();

/*
 * A transaction on the server is one pg client, and pg@8 queues a second
 * query sent while the first runs, with a DeprecationWarning; pg@9 throws.
 * So a transaction here throws too, which fails the route's test. A read
 * through `db` inside the callback stays out of the count: on the server it
 * takes a client of its own from the pool.
 */
export const BUSY_CLIENT =
  "A query was sent on a transaction that is still running one. pg@9 throws here: run the statements one after another.";

const rawOf = new WeakMap<object, Transaction>();

function oneAtATime(raw: Transaction): Transaction {
  let busy = false;
  const guarded = new Proxy(raw, {
    get(target, key) {
      const value = Reflect.get(target, key);
      if (typeof value !== "function") return value;
      if (key !== "query" && key !== "exec" && key !== "sql") return value.bind(target);
      return async (...args: unknown[]) => {
        if (busy) throw new Error(BUSY_CLIENT);
        busy = true;
        try {
          return await value.apply(target, args);
        } finally {
          busy = false;
        }
      };
    },
  });
  rawOf.set(guarded, raw);
  return guarded;
}

const begin = client.transaction.bind(client);
client.transaction = ((run: (tx: Transaction) => Promise<unknown>) =>
  begin((tx) => run(oneAtATime(tx)))) as typeof client.transaction;

/** The same transaction, read past the guard, as the server's pool reads. */
function looseOf(tx: typeof real): typeof real {
  const guarded = (tx as unknown as { session: { client: object } }).session.client;
  const raw = rawOf.get(guarded);
  return raw
    ? (drizzle({ client: raw as unknown as PGlite, schema }) as unknown as typeof real)
    : tx;
}

export const db = new Proxy(real, {
  get(target, key) {
    const store = open.getStore();
    if (key === "transaction") {
      const here = store?.tx ?? target;
      return (run: (tx: typeof real) => Promise<unknown>, config?: unknown) =>
        here.transaction((tx) => {
          const t = tx as unknown as typeof real;
          return open.run({ tx: t, loose: looseOf(t) }, () => run(t));
        }, config as never);
    }
    const here = store?.loose ?? target;
    const value = Reflect.get(here, key);
    return typeof value === "function" ? value.bind(here) : value;
  },
});

/** Nothing here opens a socket, so nothing has a pool to end. */
export const pool = {
  query: (sql: string, params?: unknown[]) => client.query(sql, params),
  end: async () => undefined,
};
export { schema };
