import { sql } from "drizzle-orm";
import { agentRuns, tasks } from "@/db/schema";

/**
 * A run on a task somebody can still see.
 *
 * A deleted task keeps its open run — the row is only marked, and a put back
 * has to give the work back with everything else. But nothing draws that run:
 * there is no card, and the lease leaves it open for up to half an hour. Read
 * without this, the board would carry a run nobody can reach and `me` would
 * count it, both saying an agent is busy with a task that is not there.
 *
 * It is an `EXISTS` rather than a join, because the answer wants no column of
 * `tasks` and a join would have to be kept out of `runColumns` by hand.
 *
 * It lives apart from `runs.ts` so that `agents.ts`, which `auth.ts` imports,
 * can ask it without pulling in the run routes' own imports.
 */
export const ON_A_TASK_YOU_CAN_SEE = sql`exists (select 1 from ${tasks} where ${tasks.id} = ${agentRuns.taskId} and ${tasks.deletedAt} is null)`;

/**
 * A run on a task that is on the board: not deleted and not archived. A
 * stopped run is read only for a card's quiet line, and an archived task has
 * no card, so its lost run would travel with every board read for nothing.
 */
export const ON_A_LIVE_TASK = sql`exists (select 1 from ${tasks} where ${tasks.id} = ${agentRuns.taskId} and ${tasks.deletedAt} is null and ${tasks.archivedAt} is null)`;
