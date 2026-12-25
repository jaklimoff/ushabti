import "server-only";
import { loadCharts } from "./charts-load";
import { listedBy, namedIn, summariesOf } from "./lists-load";
import { homeBoards, listProjects, listProjectsWithPulse } from "./queries";

type ProjectRow = Awaited<ReturnType<typeof listProjects>>[number];

/**
 * What Home draws: the pulse of every project, the charts and the lists.
 * Home reads again on every ring, so each project's tasks are read once,
 * by `homeBoards`, and the three draw from that one read. The lists are
 * known first, because they say which projects need titles and archived
 * keys.
 */
export async function loadHome(userId: string, projects: ProjectRow[]) {
  const mine = await listedBy(userId);
  const read = await homeBoards(
    projects.map((p) => p.id),
    userId,
    namedIn(mine, projects),
  );
  const [rows, charts] = await Promise.all([
    listProjectsWithPulse(userId, projects, read.pulse),
    loadCharts(userId, projects, async (row) => read.pulse.get(row.id)),
  ]);
  return { rows, lists: summariesOf(userId, mine, projects, read.lists), charts };
}
