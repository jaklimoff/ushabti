import { db } from "@/db";
import { eq, sql } from "drizzle-orm";
import { listSources, lists } from "@/db/schema";
import { body, json, readId, route } from "@/lib/api";
import { HttpError, requireMembership } from "@/lib/auth";
import { SOURCES_FULL, SOURCES_MAX, SOURCE_TWICE } from "@/lib/lists";
import { boardsOnce, ownList, sourceShape } from "@/lib/lists-load";
import { byPos } from "@/lib/order";
import { rankAfter } from "@/lib/rank";

type Ctx = { params: Promise<{ listId: string }> };

/**
 * One more project on the list, with no rules: it brings every task until
 * somebody says otherwise. Only a project the person is a member of.
 */
export const POST = route<Ctx>(async (req, ctx) => {
  const { user, list } = await ownList((await ctx.params).listId);
  const input = await body<{ projectId?: unknown }>(req);
  const projectId = readId(input.projectId, "project");
  const { role } = await requireMembership(user.id, projectId);
  /*
   * The list row is the lock: two tabs that each read nineteen sources, or
   * neither this project, would otherwise both write.
   */
  const source = await db.transaction(async (tx) => {
    await tx.execute(sql`select 1 from ${lists} where ${lists.id} = ${list.id} for no key update`);
    const sources = await tx
      .select({ projectId: listSources.projectId, position: listSources.position })
      .from(listSources)
      .where(eq(listSources.listId, list.id))
      .orderBy(byPos(listSources.position));
    /* A raw call or a second tab can ask what the editor no longer offers. */
    if (sources.some((s) => s.projectId === projectId)) throw new HttpError(400, SOURCE_TWICE);
    if (sources.length >= SOURCES_MAX) throw new HttpError(400, SOURCES_FULL);
    const [made] = await tx
      .insert(listSources)
      .values({
        listId: list.id,
        projectId,
        filters: { rules: [] },
        position: rankAfter(sources.at(-1)?.position),
      })
      .returning({
        id: listSources.id,
        projectId: listSources.projectId,
        filters: listSources.filters,
      });
    return made;
  });
  /* The page draws the new source's chips at once, so it gets what they read. */
  return json(
    { source: await sourceShape(source, { id: projectId, role }, boardsOnce(user.id)) },
    201,
  );
});
