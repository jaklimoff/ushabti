import { HttpError, requireActor } from "@/lib/auth";
import { body, humanOnly, json, route } from "@/lib/api";
import { checkSources, drawChart, readSources } from "@/lib/charts-load";
import { chartBoards } from "@/lib/queries";

/**
 * A chart as it would be drawn, before it exists. It counts through the one
 * function a saved chart does and writes nothing, which is why the picker can
 * ask it on every change. It reads the names, zones and selects of its
 * projects and no board, so a change costs the same however big they are.
 */
export const POST = route(async (req) => {
  const user = await requireActor();
  humanOnly(user);
  const sources = readSources(await body(req));
  await checkSources(sources);
  const boards = await chartBoards(sources.map((s) => s.projectId));
  const chart = await drawChart({ id: "", sources }, (id) => boards.get(id));
  if (!chart) throw new HttpError(400, "A chart counts the options of a select.");
  return json({ chart });
});
