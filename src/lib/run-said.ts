import "server-only";
import { and, desc, eq, gt, sql } from "drizzle-orm";
import { agentRuns, comments, users } from "@/db/schema";
import { cutText } from "./cut-text";
import { SAID_BODY, SAID_COUNT } from "./limits";
import type { Tx } from "./queries";
import type { SaidDTO } from "./types";

type SaidRow = {
  id: string;
  authorId: string;
  authorName: string;
  body: string;
  createdAt: Date;
  total: number;
};

/** The rows as the answer gives them: oldest first, each body cut to size. */
export function toSaid(rows: SaidRow[]): { said: SaidDTO[]; saidMore: number } {
  const total = rows[0]?.total ?? 0;
  const said = [...rows].reverse().map((row) => {
    const cut = row.body.length > SAID_BODY;
    return {
      id: row.id,
      author: { id: row.authorId, name: row.authorName },
      body: cut ? `${cutText(row.body, SAID_BODY)}…` : row.body,
      cut,
      createdAt: row.createdAt.toISOString(),
    };
  });
  return { said, saidMore: Math.max(0, total - said.length) };
}

/**
 * What people wrote on the task since the run's last report, which is the
 * run's `updated_at` before this report moves it.
 *
 * Exactly once rests on the task's row: the report and the comment route
 * both hold it before they read a clock, and both stamp with the database's
 * `clock_timestamp()`. A comment that holds the row first is committed and
 * stamped before this reads; one that waits for it is stamped after the
 * report's own new moment. The comparison stays in SQL, because a JavaScript
 * date drops the microseconds the two stamps differ by.
 *
 * Only a person's words: not an agent's, not the project's, and not those of
 * an account that is gone, which the inner join leaves out.
 */
export async function readSaid(tx: Tx, runId: string, taskId: string) {
  const rows = await tx
    .select({
      id: comments.id,
      authorId: users.id,
      authorName: users.name,
      body: comments.body,
      createdAt: comments.createdAt,
      total: sql<number>`(count(*) over ())::int`,
    })
    .from(comments)
    .innerJoin(users, eq(users.id, comments.authorId))
    .where(
      and(
        eq(comments.taskId, taskId),
        eq(users.kind, "human"),
        eq(comments.byProject, false),
        gt(
          comments.createdAt,
          sql`(select ${agentRuns.updatedAt} from ${agentRuns} where ${agentRuns.id} = ${runId})`,
        ),
      ),
    )
    .orderBy(desc(comments.createdAt), desc(comments.id))
    .limit(SAID_COUNT);
  return toSaid(rows);
}
