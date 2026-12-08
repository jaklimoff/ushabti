import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/db", () => import("@/test/db"));

const { db, BUSY_CLIENT } = await import("@/test/db");
const { sql } = await import("drizzle-orm");

/*
 * A transaction is one pg client. pg@8 warns when a second statement is sent
 * on it while the first runs, and pg@9 throws, so the route tests' database
 * throws too. The v0.70.0 pod printed the warning once: `loadRawProperties`
 * ran its two selects at once on a transaction.
 */
describe("A transaction", () => {
  it("refuses a second statement while the first one runs", async () => {
    await expect(
      db.transaction((tx) => Promise.all([tx.execute(sql`select 1`), tx.execute(sql`select 2`)])),
    ).rejects.toMatchObject({ cause: new Error(BUSY_CLIENT) });
  });

  it("takes statements one after another", async () => {
    const got = await db.transaction(async (tx) => {
      const one = await tx.execute(sql`select 1 as n`);
      const two = await tx.execute(sql`select 2 as n`);
      return [one.rows[0], two.rows[0]];
    });
    expect(got).toEqual([{ n: 1 }, { n: 2 }]);
  });

  it("lets a read through db run beside it, as the server's pool would", async () => {
    const got = await db.transaction((tx) =>
      Promise.all([tx.execute(sql`select 1 as n`), db.execute(sql`select 2 as n`)]),
    );
    expect(got.map((r) => r.rows[0])).toEqual([{ n: 1 }, { n: 2 }]);
  });
});
