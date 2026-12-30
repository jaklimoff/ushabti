// Makes a reset link for one account, from the server's command line:
//
//   node scripts/reset-password.mjs ada@example.com
//
// The way back in for somebody nobody on the web may make a link for: a sole
// owner on a server without mail, or a person who is also in a project the
// admin does not run. Whoever can run this can read the database already, so
// it names an unknown email plainly, which the web never does.
//
// Plain JavaScript with `pg` and what Node brings, as scripts/migrate.mjs is:
// the image has no other package and cannot run TypeScript. So the rules of a
// link are copied here from src/lib/reset-link.ts and src/lib/resets.ts, and
// src/lib/reset-password-script.test.ts opens a link this made with the web's
// own code, which keeps the copy true.
import { createHash, randomBytes } from "node:crypto";
import { pathToFileURL } from "node:url";
import pg from "pg";

/** `RESET_PREFIX` in src/lib/reset-link.ts. */
export const RESET_PREFIX = "ushr_";

/** `RESET_MS` in src/lib/reset-link.ts. */
export const RESET_MS = 24 * 60 * 60 * 1000;

/** Where a link starts when the board's address is not known. */
export const LOCAL_ORIGIN = "http://localhost:3000";

/** `hashToken` in src/lib/agents.ts. */
function hashToken(token) {
  return createHash("sha256").update(token).digest("hex");
}

/**
 * Makes one link for the account that uses this email, as `makeResetToken`
 * does: only the digest is stored, `made_by` stays empty, and the rows that
 * are spent or past their day go. An older live row is left alone, because
 * the reader calls it superseded. It answers the only copy of the token, or
 * why there is none; then it has written nothing.
 */
export async function makeResetLink(client, email) {
  const wanted = String(email ?? "")
    .trim()
    .toLowerCase();
  if (!wanted) return { made: false, why: "no-email" };

  const { rows } = await client.query(
    `SELECT id, name, email, kind, password_hash FROM users WHERE email = $1 LIMIT 1`,
    [wanted],
  );
  const user = rows[0];
  if (!user) return { made: false, why: "no-account", email: wanted };
  const account = { name: user.name, email: user.email };
  if (user.kind === "agent") return { made: false, why: "agent", ...account };
  if (!user.password_hash) return { made: false, why: "no-password", ...account };

  const token = RESET_PREFIX + randomBytes(32).toString("base64url");
  const now = new Date();
  await client.query("BEGIN");
  try {
    await client.query(
      `INSERT INTO password_resets (user_id, hash, made_by, expires_at) VALUES ($1, $2, NULL, $3::timestamptz)`,
      [user.id, hashToken(token), new Date(now.getTime() + RESET_MS).toISOString()],
    );
    await client.query(
      `DELETE FROM password_resets WHERE user_id = $1 AND (used_at IS NOT NULL OR expires_at <= $2::timestamptz)`,
      [user.id, now.toISOString()],
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  }
  return { made: true, token, ...account };
}

/**
 * The board's public address, as `forgotConfig` reads `USHABTI_URL`: only an
 * http or https address counts. Null when it is not set or not one.
 */
export function boardOrigin(value) {
  const url = String(value ?? "").trim();
  if (!/^https?:\/\//i.test(url)) return null;
  try {
    new URL(url);
  } catch {
    return null;
  }
  return url.replace(/\/+$/, "");
}

/** What the command prints for a link it made, one line each. */
export function linkLines(made, origin) {
  const lines = [
    `A reset link for ${made.name} <${made.email}>:`,
    "",
    `  ${origin ?? LOCAL_ORIGIN}/reset/${made.token}`,
    "",
    "It works once, for 24 hours.",
    "The old password works until the link is used.",
  ];
  if (!origin) {
    lines.push(`USHABTI_URL is not set: put the address of the board in place of ${LOCAL_ORIGIN}.`);
  }
  return lines;
}

/** What the command says when it made no link. */
export function refusalLine(answer) {
  switch (answer.why) {
    case "no-account":
      return `No account uses ${answer.email}.`;
    case "agent":
      return `${answer.name} is an agent. An agent has no password, only tokens.`;
    case "no-password":
      return `${answer.name} <${answer.email}> has no password, so there is none to reset.`;
    default:
      return USAGE;
  }
}

const USAGE = "Usage: node scripts/reset-password.mjs <email>";

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const email = (process.argv[2] ?? "").trim();
  if (!email) {
    console.error(USAGE);
    console.error("It prints a link that sets a new password for that account.");
    process.exit(1);
  }
  // As scripts/migrate.mjs: the direct connection when there is one. An empty
  // DATABASE_DIRECT_URL is unset, as `directDatabaseUrl()` reads it.
  const connectionString = process.env.DATABASE_DIRECT_URL || process.env.DATABASE_URL;
  if (!connectionString) {
    console.error("DATABASE_URL is not set.");
    process.exit(1);
  }
  const client = new pg.Client({ connectionString, connectionTimeoutMillis: 10_000 });
  // A dropped connection is answered by the query that was waiting on it.
  client.on("error", () => undefined);
  let answer;
  try {
    await client.connect();
    answer = await makeResetLink(client, email);
  } catch (error) {
    // Never the error's message: some name the host, and a URL may carry the password.
    const code = error && typeof error === "object" && "code" in error ? ` (${error.code})` : "";
    console.error(`The database did not answer${code}. No link was made.`);
    process.exitCode = 1;
  } finally {
    await client.end().catch(() => undefined);
  }
  if (answer?.made) {
    console.log(linkLines(answer, boardOrigin(process.env.USHABTI_URL)).join("\n"));
  } else if (answer) {
    console.error(refusalLine(answer));
    process.exitCode = 1;
  }
}
