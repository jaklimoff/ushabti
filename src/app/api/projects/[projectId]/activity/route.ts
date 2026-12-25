import { HttpError } from "@/lib/auth";
import { guard, json, route } from "@/lib/api";
import { isId } from "@/lib/ids";
import { isMoment, readLimit } from "@/lib/moment";
import { loadActivityFeed } from "@/lib/queries";

type Ctx = { params: Promise<{ projectId: string }> };

/**
 * What happened in a project after a moment, oldest first.
 *
 * The stream rings; this is what it rang about. An agent that waits for work
 * reads it after every ring and after every reconnect, so a task created
 * while its socket was down still reaches it. Without `after` it answers
 * nothing and the server's clock, which is where a new reader starts.
 *
 * A page ends inside a moment whenever one write made more lines than a page
 * holds, so the next page is asked with `afterId` too: the last line read,
 * beside its own `createdAt` as `after`.
 *
 * Any member may read it, a person or an agent: it says nothing the task
 * panels do not already say.
 */
export const GET = route<Ctx>(async (req, ctx) => {
  const { projectId } = await ctx.params;
  await guard(projectId);

  const url = new URL(req.url);
  const afterRaw = url.searchParams.get("after");
  const limit = readLimit(url.searchParams.get("limit"), 200, 1, 500);

  if (!afterRaw) return json({ entries: [], now: new Date().toISOString() });

  if (!isMoment(afterRaw))
    throw new HttpError(400, "after must be an ISO date in the years 0001 to 9999.");
  const after = new Date(afterRaw);

  const afterId = url.searchParams.get("afterId");
  if (afterId !== null && !isId(afterId)) {
    throw new HttpError(400, "afterId must be the id of a line in the feed.");
  }

  const entries = await loadActivityFeed(projectId, after, limit, afterId);
  return json({ entries, now: new Date().toISOString() });
});
