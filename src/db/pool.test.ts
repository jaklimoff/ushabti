import { afterEach, describe, expect, it, vi } from "vitest";
import {
  classifyDbError,
  isDatabaseTimeout,
  TIMEOUTS,
  timeoutSettings,
  uniqueViolation,
} from "./timeouts";

vi.mock("server-only", () => ({}));

/*
 * The production build compiles a module once for the route chunks and once
 * for the page chunks. A fresh module registry is the same thing in a test:
 * whatever the module keeps for itself, it keeps twice.
 */
describe("One of each per process", () => {
  afterEach(() => vi.restoreAllMocks());

  it("keeps one pool however often the module is loaded", async () => {
    vi.resetModules();
    const first = await import("./index");
    vi.resetModules();
    const second = await import("./index");
    expect(second.pool).toBe(first.pool);
  });

  it("keeps one rate limiter however often the module is loaded", async () => {
    vi.resetModules();
    const first = await import("@/lib/rate-limit");
    vi.resetModules();
    const second = await import("@/lib/rate-limit");
    expect(second.limiter).toBe(first.limiter);
  });

  it("waits at most ten seconds for a connection, and hears a dead one", async () => {
    const { pool } = await import("./index");
    expect(pool.options.connectionTimeoutMillis).toBe(10_000);
    expect(pool.listenerCount("error")).toBeGreaterThan(0);
  });

  it("hands a new client out only once its limits are answered", async () => {
    const { pool } = await import("./index");
    let answer = () => {};
    const said: string[] = [];
    const client = {
      query: (q: string) => {
        said.push(q);
        return new Promise<void>((resolve) => (answer = resolve));
      },
    };
    const done = vi.fn();
    pool.options.verify!(client as never, done);
    expect(said).toEqual([timeoutSettings(false)]);
    await Promise.resolve();
    expect(done).not.toHaveBeenCalled();
    answer();
    await vi.waitFor(() => expect(done).toHaveBeenCalledWith());
    expect(pool.listenerCount("connect")).toBe(0);
  });

  it("sets the limits again at the start of every transaction", async () => {
    const { db, pool } = await import("./index");
    const said: string[] = [];
    const client = {
      query: async (q: string | { text: string }) => {
        said.push(typeof q === "string" ? q : q.text);
        return { rows: [], rowCount: 0, command: "", fields: [] };
      },
      release: () => {},
    };
    vi.spyOn(pool, "connect").mockImplementation((async () => client) as never);
    await db.transaction(async () => {});
    expect(said[0]).toBe("begin");
    expect(said[1]).toBe(timeoutSettings(true));
    expect(said.at(-1)).toBe("commit");
  });
});

describe("The limits", () => {
  it("cover a statement, a lock and a silent transaction, for the session or one transaction", () => {
    expect(timeoutSettings(false)).toContain(
      `'statement_timeout', '${TIMEOUTS.statementMs}', false`,
    );
    expect(timeoutSettings(true)).toContain(`'lock_timeout', '${TIMEOUTS.lockMs}', true`);
    expect(timeoutSettings(true)).toContain(
      `'idle_in_transaction_session_timeout', '${TIMEOUTS.idleInTransactionMs}', true`,
    );
  });

  it("are told apart from every other failure, also when wrapped", () => {
    const pg = (code: string) => Object.assign(new Error("pg"), { code });
    expect(isDatabaseTimeout(pg("57014"))).toBe(true);
    expect(isDatabaseTimeout(pg("55P03"))).toBe(true);
    expect(isDatabaseTimeout(pg("25P03"))).toBe(true);
    expect(isDatabaseTimeout(new Error("Failed query", { cause: pg("55P03") }))).toBe(true);
    expect(isDatabaseTimeout(new Error("timeout exceeded when trying to connect"))).toBe(true);
    expect(isDatabaseTimeout(pg("23505"))).toBe(false);
    expect(isDatabaseTimeout(new Error("Something else"))).toBe(false);
    expect(isDatabaseTimeout(null)).toBe(false);
    expect(isDatabaseTimeout(pg("40P01"))).toBe(false);
  });
});

describe("A busy database", () => {
  const pg = (code: string, extra: Record<string, unknown> = {}) =>
    Object.assign(new Error("pg"), { code, ...extra });

  it.each([
    "57014",
    "55P03",
    "25P03",
    "40P01",
    "40001",
    "08000",
    "08006",
    "08P01",
    "57P01",
    "57P02",
    "57P03",
    "ECONNREFUSED",
    "ECONNRESET",
  ])("reads %s as busy", (code) => {
    expect(classifyDbError(pg(code))).toBe("busy");
  });

  it("reads a lost connection and a connect timeout as busy", () => {
    expect(classifyDbError(new Error("Connection terminated unexpectedly"))).toBe("busy");
    expect(classifyDbError(new Error("Connection terminated"))).toBe("busy");
    expect(classifyDbError(new Error("timeout exceeded when trying to connect"))).toBe("busy");
  });

  it("finds the code in what an error wraps", () => {
    expect(classifyDbError(new Error("Failed query", { cause: pg("40P01") }))).toBe("busy");
    expect(
      classifyDbError(new Error("Failed query", { cause: new Error("Connection terminated") })),
    ).toBe("busy");
  });

  it("reads anything else as nothing, a unique violation too", () => {
    expect(classifyDbError(pg("23505", { constraint: "users_email_key" }))).toBe(null);
    expect(classifyDbError(pg("23503"))).toBe(null);
    expect(classifyDbError(new Error("Something else"))).toBe(null);
    expect(classifyDbError(null)).toBe(null);
  });
});

describe("A unique violation", () => {
  const pg = (code: string, constraint?: string) =>
    Object.assign(new Error("pg"), { code, constraint });

  it("names only the constraint it broke, also when wrapped", () => {
    expect(uniqueViolation(pg("23505", "users_email_key"), "users_email_key")).toBe(true);
    expect(
      uniqueViolation(
        new Error("Failed query", { cause: pg("23505", "users_email_key") }),
        "users_email_key",
      ),
    ).toBe(true);
    expect(uniqueViolation(pg("23505", "projects_key"), "users_email_key")).toBe(false);
    expect(uniqueViolation(pg("23503", "users_email_key"), "users_email_key")).toBe(false);
    expect(uniqueViolation(null, "users_email_key")).toBe(false);
  });
});
