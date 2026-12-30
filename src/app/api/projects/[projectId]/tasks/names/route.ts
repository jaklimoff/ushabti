import { guard, json, route } from "@/lib/api";
import { taskNames } from "@/lib/queries";

type Ctx = { params: Promise<{ projectId: string }> };

/**
 * Every task of the project by its key and title, live and archived. A list's
 * editor holds no board, so its task picker searches these. It is guarded as
 * the board read is: any member, a person or an agent, because it says
 * nothing the board read did not say before.
 */
export const GET = route<Ctx>(async (_req, ctx) => {
  const { projectId } = await ctx.params;
  await guard(projectId);
  return json({ tasks: await taskNames(projectId) });
});
