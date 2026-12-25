import { notFound, redirect } from "next/navigation";
import { loginFor } from "@/lib/next-path";
import { HttpError } from "@/lib/auth";
import { renderMembership, renderUser } from "@/lib/auth-render";
import { loadBoard, loadDeletedTasks } from "@/lib/queries";
import { Archive } from "@/components/archive/Archive";

export const dynamic = "force-dynamic";

export const metadata = { title: "Archived · Ushabti" };

/**
 * The archive sits beside Settings rather than in the view strip: it is not a
 * view, and no view draws an archived task. It reads the board the way every
 * other project page does, because the archived rows arrive with it.
 *
 * The deleted rows do not. A deleted task must reach no board, so the board
 * answer never carries one and this page asks for them separately — the same
 * read `GET /api/projects/{projectId}/deleted` answers, which also sweeps the
 * rows whose thirty days are over.
 */
export default async function ArchivedPage({ params }: { params: Promise<{ projectId: string }> }) {
  const user = await renderUser();
  const { projectId } = await params;
  if (!user) redirect(loginFor(`/p/${encodeURIComponent(projectId)}/archived`));

  let role: string;
  try {
    role = (await renderMembership(user.id, projectId)).role;
  } catch (err) {
    if (err instanceof HttpError) notFound();
    throw err;
  }

  const [board, deleted] = await Promise.all([
    loadBoard(projectId, role, user.id, null, true),
    loadDeletedTasks(projectId),
  ]);
  return <Archive initial={board} deleted={deleted} user={user} />;
}
