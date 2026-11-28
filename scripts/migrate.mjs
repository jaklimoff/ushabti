// Applies every SQL file in ./drizzle that the database has not seen yet.
// Plain JavaScript on purpose: the production image installs no dev packages,
// so this must run with nothing but `pg` and `drizzle-orm`.
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";

// A migration wants a session of its own, so it skips a pooler when it can.
// An empty DATABASE_DIRECT_URL is unset, as `directDatabaseUrl()` reads it.
const connectionString = process.env.DATABASE_DIRECT_URL || process.env.DATABASE_URL;
if (!connectionString) {
  console.error("DATABASE_URL is not set.");
  process.exit(1);
}

// One connection, kept for the whole run, so the lock timeout below holds.
const pool = new Pool({
  connectionString,
  max: 1,
  connectionTimeoutMillis: 10_000,
  idleTimeoutMillis: 0,
});

try {
  // A statement, not a startup option, which a pooler refuses. No
  // statement_timeout: a data migration may be long. A transaction pooler may
  // drop this session SET, which is no worse than before.
  await pool.query("SET lock_timeout = '30s'");
  await migrate(drizzle(pool), { migrationsFolder: "./drizzle" });
  console.log("migrations applied");
} catch (error) {
  console.error("migration failed:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await pool.end();
}
