import { HttpError } from "@/lib/auth";
import { body, broadcast, clientIdOf, guard, json, mayOnly, route } from "@/lib/api";
import { withProjectLock } from "@/lib/queries";
import { moveRow } from "@/lib/row-order-write";

type Ctx = { params: Promise<{ projectId: string }> };

/**
 * Moves one row of the order the card, the list and Settings share: a
 * property, or a part a task has of its own. The body names the row and the
 * row it landed after, or null for the front, so the rank is made here under
 * the project lock and never in a browser.
 *
 * It is the move of a property, so it asks what that asks: an agent with
 * **Change structure** off may not. The answer carries what was written, so
 * the browser that asked can take the real ranks in place of its guess.
 */
export const POST = route<Ctx>(async (req, ctx) => {
  const { projectId } = await ctx.params;
  const { user, membership } = await guard(projectId);
  mayOnly(user, membership, "structure");

  const input = await body<{ id?: unknown; afterId?: unknown }>(req);
  if (typeof input.id !== "string" || !input.id) throw new HttpError(400, "Say which row moves.");
  if (input.afterId !== null && typeof input.afterId !== "string") {
    throw new HttpError(400, "Say which row it lands after, or null for the front.");
  }
  const id = input.id;
  const afterId = input.afterId;

  const plan = await withProjectLock(projectId, (tx) => moveRow(tx, projectId, id, afterId));
  if (plan) await broadcast({ projectId, scope: "board", clientId: clientIdOf(req) });
  return json({ property: plan?.property ?? null, rowRanks: plan?.ranks ?? null });
});
