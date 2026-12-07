// Applies every SQL file in ./drizzle that the database has not seen yet.
// Plain JavaScript on purpose: the production image installs no dev packages,
// so this must run with nothing but `pg` and `drizzle-orm`.
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";

// Any number will do, as long as nothing else in the database takes it.
const MIGRATE_LOCK = 7_268_520_330_001;

// A migration wants a session of its own, so it skips a pooler when it can.
// An empty DATABASE_DIRECT_URL is unset, as `directDatabaseUrl()` reads it.
const connectionString = process.env.DATABASE_DIRECT_URL || process.env.DATABASE_URL;
if (!connectionString) {
  console.error("DATABASE_URL is not set.");
  process.exit(1);
}

const pool = new Pool({
  connectionString,
  max: 1,
  connectionTimeoutMillis: 10_000,
  idleTimeoutMillis: 0,
});

try {
  const db = drizzle(pool);
  // Drizzle reads the last migration outside its own transaction, so two
  // containers that start together both read the same state and both apply
  // what is pending. The whole migrate runs in one transaction that first
  // takes a lock: the second start waits there, then reads what the first
  // wrote and finds nothing to do. It is a transaction lock, not a session
  // one, because a pooler in transaction mode drops session state; a commit,
  // a rollback or a dropped connection releases it.
  await db.transaction(async (tx) => {
    // No timeout on the wait: the other start may be running a long data
    // migration, and giving up would only restart the container into the
    // same wait.
    await tx.execute(sql`SET LOCAL lock_timeout = 0`);
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${MIGRATE_LOCK})`);
    // No statement_timeout: a data migration may be long.
    await tx.execute(sql`SET LOCAL lock_timeout = '30s'`);
    // Drizzle's migrator opens a transaction of its own. Inside this one it
    // must run on this connection and open nothing, or its commit would
    // release the lock early.
    const session = {
      execute: (query) => tx.session.execute(query),
      all: (query) => tx.session.all(query),
      transaction: (work) => work(tx),
    };
    await migrate({ dialect: tx.dialect, session }, { migrationsFolder: "./drizzle" });
  });
  console.log("migrations applied");
} catch (error) {
  console.error("migration failed:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await pool.end();
}
