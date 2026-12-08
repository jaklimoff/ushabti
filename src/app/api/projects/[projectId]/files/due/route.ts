import { eq } from "drizzle-orm";
import { db } from "@/db";
import { projects } from "@/db/schema";
import { HttpError } from "@/lib/auth";
import { adminOnly, guard, json, route } from "@/lib/api";
import { readFileRetention, retentionRefused } from "@/lib/file-retention";
import { dueFiles } from "@/lib/file-sweep";

type Ctx = { params: Promise<{ projectId: string }> };

/**
 * What a change of file retention would remove now: `?video=7` asks about
 * the saved rules with videos at 7 days. Settings asks it before it saves a
 * rule, so the question names real numbers. It writes nothing, and it is
 * guarded as the change itself is, because only the one who may make the
 * change needs to know what it costs.
 */
export const GET = route<Ctx>(async (req, ctx) => {
  const { projectId } = await ctx.params;
  const { user, membership } = await guard(projectId);
  adminOnly(user, membership, "change how long files are kept");

  const params = new URL(req.url).searchParams;
  const given: Record<string, unknown> = {};
  for (const [kind, raw] of params) {
    given[kind] = raw === "keep" ? "keep" : /^\d+$/.test(raw) ? Number(raw) : raw;
  }
  const refused = retentionRefused(given);
  if (refused) throw new HttpError(400, refused);

  const [row] = await db
    .select({ fileRetention: projects.fileRetention })
    .from(projects)
    .where(eq(projects.id, projectId));
  const saved = readFileRetention(row?.fileRetention);
  const rules = readFileRetention({ ...saved, ...given });
  return json(await dueFiles(projectId, rules));
});
