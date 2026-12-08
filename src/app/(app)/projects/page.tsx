import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { listProjects, listProjectsWithPulse, pulseBoards } from "@/lib/queries";
import { listSummaries } from "@/lib/lists-load";
import { loadCharts } from "@/lib/charts-load";
import { ProjectList } from "@/components/projects/ProjectList";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Home · Ushabti" };

/** `?new` is an old link to the form Home used to hold; it has a page now. */
export default async function ProjectsPage({
  searchParams,
}: {
  searchParams: Promise<{ new?: string }>;
}) {
  if ((await searchParams).new !== undefined) redirect("/projects/new");
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  const projects = await listProjects(user.id);
  /* The pulse, the charts and the lists read only a part of each board, all
     projects at once. Home reads no whole board. */
  const parts = pulseBoards(
    projects.map((p) => p.id),
    user.id,
  );
  const [rows, lists, charts] = await Promise.all([
    parts.then((read) => listProjectsWithPulse(user.id, projects, read)),
    listSummaries(user.id, projects),
    parts.then((read) => loadCharts(user.id, projects, async (row) => read.get(row.id))),
  ]);
  return (
    <ProjectList
      user={user}
      lists={lists}
      charts={charts.charts}
      chartChoices={charts.choices}
      projects={rows.map((r) => ({
        id: r.id,
        name: r.name,
        key: r.key,
        color: r.color,
        role: r.role,
        waiting: r.waiting,
        handedOver: r.handedOver,
        pulse: r.pulse,
      }))}
    />
  );
}
