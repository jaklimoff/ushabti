import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { HttpError } from "@/lib/auth";
import { renderMembership, renderUser } from "@/lib/auth-render";
import { loadBoard } from "@/lib/queries";
import { firstPageBoard } from "@/lib/archived-named";
import { BoardApp } from "@/components/board/BoardApp";
import { loginFor } from "@/lib/next-path";

export const dynamic = "force-dynamic";

/** The tab says which board it is, so three open boards can be told apart. */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ projectId: string }>;
}): Promise<Metadata> {
  const user = await renderUser();
  if (!user) return { title: "Ushabti" };
  const { projectId } = await params;
  try {
    const { projectName } = await renderMembership(user.id, projectId);
    return { title: `${projectName} · Ushabti` };
  } catch {
    return { title: "Ushabti" };
  }
}

export default async function BoardPage({
  params,
  searchParams,
}: {
  params: Promise<{ projectId: string }>;
  searchParams: Promise<{ task?: string; view?: string; comment?: string; answer?: string }>;
}) {
  const user = await renderUser();
  const { projectId } = await params;
  const { task, view, comment, answer } = await searchParams;
  if (!user) {
    // A sign-in brings the person back to this board, on the same task and view.
    const back = new URLSearchParams();
    if (typeof task === "string") back.set("task", task);
    if (typeof view === "string") back.set("view", view);
    if (typeof comment === "string") back.set("comment", comment);
    if (typeof answer === "string") back.set("answer", answer);
    const query = back.size ? `?${back}` : "";
    redirect(loginFor(`/p/${encodeURIComponent(projectId)}${query}`));
  }

  let role: string;
  try {
    role = (await renderMembership(user.id, projectId)).role;
  } catch (err) {
    if (err instanceof HttpError) notFound();
    throw err;
  }

  const board = await loadBoard(projectId, role, user.id);
  /* A task in the address may be archived, and its panel's words link keys,
     so that first page keeps the whole list. */
  const opensTask = typeof task === "string" || typeof comment === "string";
  return (
    <BoardApp
      initial={opensTask ? board : firstPageBoard(board)}
      user={user}
      initialTask={task ?? null}
      initialComment={typeof comment === "string" ? comment : null}
      initialAnswer={answer === "1"}
      initialView={typeof view === "string" ? view : null}
    />
  );
}
