import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { loginFor } from "@/lib/next-path";
import { renderUser } from "@/lib/auth-render";
import { listProjects } from "@/lib/queries";
import { loadHome } from "@/lib/home-load";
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
  const user = await renderUser();
  if (!user) redirect(loginFor("/projects"));

  const projects = await listProjects(user.id);
  /* The pulse, the charts and the lists read only a part of each board, all
     projects at once and each once. Home reads no whole board. */
  const { rows, lists, charts } = await loadHome(user.id, projects);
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
