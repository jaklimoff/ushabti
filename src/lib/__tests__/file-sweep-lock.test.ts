import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/*
 * Several replicas run the timer. A pass first asks Postgres for the sweep's
 * advisory lock without waiting, and a replica that does not get it skips
 * the pass: it reads no project, marks no row and removes no object.
 *
 * Drizzle runs for real over a fake client, so the test reads the statements
 * and says what each one answers.
 */
const fake = vi.hoisted(() => ({
  sql: [] as string[],
  locked: false,
  removed: [] as string[],
}));

vi.mock("server-only", () => ({}));
vi.mock("@/db", async () => {
  const { drizzle } = await import("drizzle-orm/node-postgres");
  const schema = await import("@/db/schema");
  const client = {
    query: async (q: string | { text: string; rowMode?: string }) => {
      const text = typeof q === "string" ? q : q.text;
      fake.sql.push(text);
      if (text.includes("pg_try_advisory_xact_lock")) {
        return { rows: [{ got: !fake.locked }], rowCount: 1, fields: [] };
      }
      return { rows: [], rowCount: 0, fields: [] };
    },
  };
  /* A transaction here is the same client, as one pg connection would be. */
  const pool = { ...client, connect: async () => ({ ...client, release: () => {} }) };
  return { db: drizzle(pool as never, { schema }) };
});
vi.mock("@/lib/storage", () => ({
  removeObject: async (key: string) => {
    fake.removed.push(key);
  },
}));

const { startFileSweep, sweepFiles, SWEEP_EVERY_MS } = await import("@/lib/file-sweep");

beforeEach(() => {
  for (const [k, v] of Object.entries({ S3_BUCKET: "b", S3_ACCESS_KEY: "k", S3_SECRET_KEY: "s" }))
    vi.stubEnv(k, v);
  fake.sql = [];
  fake.removed = [];
  fake.locked = false;
});
afterEach(() => vi.unstubAllEnvs());

describe("the sweep's lock", () => {
  it("takes the lock first, in the transaction, without waiting", async () => {
    expect(await sweepFiles()).toEqual({ swept: true, removed: 0 });
    const work = fake.sql.filter((s) => !/^(begin|commit|rollback)$/i.test(s.trim()));
    expect(work[0]).toMatch(/pg_try_advisory_xact_lock/);
    expect(work.slice(1).some((s) => /from "attachments"/.test(s))).toBe(true);
  });

  it("a second sweep skips the pass while another holds the lock", async () => {
    fake.locked = true;
    expect(await sweepFiles()).toEqual({ swept: false, removed: 0 });
    const work = fake.sql.filter((s) => !/^(begin|commit|rollback)$/i.test(s.trim()));
    expect(work).toHaveLength(1);
    expect(work[0]).toMatch(/pg_try_advisory_xact_lock/);
    expect(fake.removed).toEqual([]);
  });

  it("runs on its own: a few minutes after the start, then every hour", async () => {
    vi.useFakeTimers();
    const passes = () => fake.sql.filter((s) => s.includes("pg_try_advisory_xact_lock")).length;
    const stop = startFileSweep();
    try {
      expect(SWEEP_EVERY_MS).toBe(60 * 60 * 1000);
      await vi.advanceTimersByTimeAsync(4 * 60 * 1000);
      expect(passes()).toBe(0);
      await vi.advanceTimersByTimeAsync(60 * 1000);
      expect(passes()).toBe(1);
      await vi.advanceTimersByTimeAsync(55 * 60 * 1000);
      expect(passes()).toBe(2);
      await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
      expect(passes()).toBe(3);
    } finally {
      stop();
      vi.useRealTimers();
    }
  });
});
