import { eq } from "drizzle-orm";
import { projects } from "@/db/schema";
import { body, broadcast, clientIdOf, guard, humanOnly, json, route } from "@/lib/api";
import { readCardView } from "@/lib/card-view";
import { defaultGroupById, loadProperties, withProjectLock } from "@/lib/queries";

type Ctx = { params: Promise<{ projectId: string }> };

/**
 * Arranges the card every board of this project draws.
 *
 * A person does this, not an agent: the card view is the shape of the board
 * rather than anything on it, and an agent that lost its token would otherwise
 * take the board apart. Any member may arrange it, because everybody has to
 * read the result.
 *
 * The body carries the whole card view, or null to go back to the default. It
 * goes through `readCardView` before it is stored, so what lands in the row is
 * already true: the title has not moved, one row holds the edge, and no row
 * names a property that is gone.
 */
export const PATCH = route<Ctx>(async (req, ctx) => {
  const { projectId } = await ctx.params;
  const { user } = await guard(projectId);
  humanOnly(user);

  const input = await body<{ cardView?: unknown }>(req);

  /* Under the project lock, as a card toggle and a Look copy write the same
     column: a write past it could land between their read and their write. */
  if (input.cardView === null) {
    await withProjectLock(projectId, (tx) =>
      tx.update(projects).set({ cardView: null }).where(eq(projects.id, projectId)),
    );
    await broadcast({ projectId, scope: "board", clientId: clientIdOf(req) });
    return json({ ok: true });
  }

  const cardView = await withProjectLock(projectId, async (tx) => {
    const [properties, groupById] = await Promise.all([
      loadProperties(projectId, tx),
      defaultGroupById(projectId, tx),
    ]);
    const read = readCardView(input.cardView, properties, groupById);
    await tx.update(projects).set({ cardView: read }).where(eq(projects.id, projectId));
    return read;
  });
  await broadcast({ projectId, scope: "board", clientId: clientIdOf(req) });
  return json({ cardView });
});
