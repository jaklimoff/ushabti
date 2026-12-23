import { HttpError, requireActor, requireMembership } from "@/lib/auth";
import { body, humanOnly, json, readId, route } from "@/lib/api";
import { filtersTooBig } from "@/lib/filters";
import { sourceCount } from "@/lib/lists";
import { boardsOnce, sourceShape } from "@/lib/lists-load";

/**
 * One project as a list would read it under these rules, before any list
 * exists: what its chips need, and how many tasks it gives. It writes
 * nothing, which is why the new list's page can ask it on every change.
 */
export const POST = route(async (req) => {
  const user = await requireActor();
  humanOnly(user);
  const input = await body<{ projectId?: unknown; filters?: unknown }>(req);
  const projectId = readId(input.projectId, "project");
  /* The same cap as the list's create: the preview reads the rules on
     every change, and a huge set would hold the server as long. */
  const tooBig = filtersTooBig(input.filters);
  if (tooBig) throw new HttpError(400, tooBig);
  const { role } = await requireMembership(user.id, projectId);
  const boardOf = boardsOnce(user.id);
  const row = { id: projectId, role };
  const source = await sourceShape({ id: "", projectId, filters: input.filters }, row, boardOf);
  return json({ source, count: sourceCount(input.filters, await boardOf(row), user.id) });
});
