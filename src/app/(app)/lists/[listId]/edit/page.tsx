import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { loginFor } from "@/lib/next-path";
import { renderUser } from "@/lib/auth-render";
import { boardsFor, findList, sourceShape, sourcesOf } from "@/lib/lists-load";
import { listProjects } from "@/lib/queries";
import { ListEditor } from "@/components/lists/ListEditor";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Edit list · Ushabti" };

/**
 * Making a list. A source of a project the person left is not drawn: its
 * properties are not theirs to read any more. It is kept, and comes back
 * when they rejoin.
 */
export default async function EditListRoute({ params }: { params: Promise<{ listId: string }> }) {
  const user = await renderUser();
  const { listId } = await params;
  if (!user) redirect(loginFor(`/lists/${encodeURIComponent(listId)}/edit`));
  const list = await findList(listId, user.id);
  if (!list) notFound();

  const [sources, projects] = await Promise.all([sourcesOf([list.id]), listProjects(user.id)]);
  const boards = await boardsFor(sources, projects);
  const shapes = sources.flatMap((source) => {
    const board = boards.find((b) => b.project.id === source.projectId);
    return board ? [sourceShape(source, board)] : [];
  });
  return (
    <ListEditor
      user={user}
      list={list}
      sources={shapes}
      hidden={sources.length - shapes.length}
      projects={projects.map((p) => ({ id: p.id, key: p.key, name: p.name, color: p.color }))}
    />
  );
}
