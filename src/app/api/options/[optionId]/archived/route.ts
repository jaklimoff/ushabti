import { HttpError } from "@/lib/auth";
import { guard, json, route } from "@/lib/api";
import { archivedUnderOption, optionPropertyId } from "@/lib/queries";

type Ctx = { params: Promise<{ optionId: string }> };

/**
 * The archived tasks under this option, as ids in board order. The board
 * carries the archived tasks themselves and only a count per option, so a
 * roadmap bar's panel asks this when it opens. Any member or agent may ask,
 * as the count route: a read hands out no access.
 */
export const GET = route<Ctx>(async (_req, ctx) => {
  const { optionId } = await ctx.params;
  const owner = await optionPropertyId(optionId);
  if (!owner) throw new HttpError(404, "Option not found.");
  await guard(owner.projectId);
  return json({ taskIds: await archivedUnderOption(owner.projectId, owner.propertyId, optionId) });
});
