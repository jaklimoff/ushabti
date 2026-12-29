import "server-only";
import { and, asc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { listSources, lists } from "@/db/schema";
import { humanOnly, readId } from "./api";
import { HttpError, requireActor } from "./auth";
import { listGroups, sourceRules, summaryOf, type ListSummary, type StoredSource } from "./lists";
import { tasksInRules } from "./filters";
import { isId } from "./ids";
import { byPos } from "./order";
import { listBoards, listProjects, type ListBoard } from "./queries";
import type { Searchable } from "./search";
import type { BoardData, ViewFilters } from "./types";

/**
 * The server half of a list: whose it is, and the boards its sources read.
 * The reading itself is `lists.ts`, which never touches the database.
 */

export type ProjectRow = Awaited<ReturnType<typeof listProjects>>[number];

/**
 * The person's own list, or a 404. A list another person owns answers the
 * same as one that does not exist, so an id never tells anybody it is there.
 * An agent is refused first: it has no lists, as it has no lens.
 */
export async function ownList(listId: string) {
  const user = await requireActor();
  humanOnly(user);
  const list = await findList(readId(listId, "list"), user.id);
  if (!list) throw new HttpError(404, "List not found.");
  return { user, list };
}

export async function listsOf(userId: string) {
  return db
    .select({ id: lists.id, name: lists.name, position: lists.position })
    .from(lists)
    .where(eq(lists.userId, userId))
    .orderBy(byPos(lists.position), asc(lists.createdAt));
}

export async function sourcesOf(
  listIds: string[],
): Promise<(StoredSource & { listId: string; position: string })[]> {
  if (listIds.length === 0) return [];
  return db
    .select({
      id: listSources.id,
      listId: listSources.listId,
      projectId: listSources.projectId,
      filters: listSources.filters,
      position: listSources.position,
    })
    .from(listSources)
    .where(inArray(listSources.listId, listIds))
    .orderBy(byPos(listSources.position));
}

/**
 * The boards of the projects these sources name that the person is still a
 * member of, in their project order. A source of a project they left finds
 * no board here, so it brings nothing; nothing deletes it. It reads the
 * light board of `listBoards`, as Home does, so a list's page and its card
 * on Home read alike.
 */
export async function boardsFor(
  sources: Pick<StoredSource, "projectId">[],
  projects: Pick<ProjectRow, "id">[],
): Promise<ListBoard[]> {
  return inOrder(projects, await listBoards(namedIn({ sources }, projects)));
}

/** One project's board as a list reads it. A project gone since the membership was read is not found. */
export async function boardOf(projectId: string): Promise<ListBoard> {
  const board = (await listBoards([projectId])).get(projectId);
  if (!board) throw new HttpError(404, "Project not found.");
  return board;
}

/* In the person's project order; a project deleted between the reads is gone. */
function inOrder(projects: Pick<ProjectRow, "id">[], read: Map<string, ListBoard>): ListBoard[] {
  return projects.flatMap((p) => read.get(p.id) ?? []);
}

/** The person's lists and their sources, before any board is read. */
export async function listedBy(userId: string) {
  const rows = await listsOf(userId);
  const sources = await sourcesOf(rows.map((l) => l.id));
  return { rows, sources };
}

export type Listed = Awaited<ReturnType<typeof listedBy>>;

/** The projects a list names, of these, so only those are read for a list. */
export function namedIn(
  { sources }: { sources: Pick<StoredSource, "projectId">[] },
  projects: Pick<ProjectRow, "id">[],
): string[] {
  const named = new Set(sources.map((s) => s.projectId));
  return projects.filter((p) => named.has(p.id)).map((p) => p.id);
}

/**
 * The cards of the person's lists, from boards somebody already read. Home
 * hands in the one read its pulse and its charts draw from.
 */
export function summariesOf(
  userId: string,
  { rows, sources }: Listed,
  projects: ProjectRow[],
  read: Map<string, ListBoard>,
): ListSummary[] {
  const boards = inOrder(projects, read);
  return rows.map((list) =>
    summaryOf(
      list,
      listGroups(
        sources.filter((s) => s.listId === list.id),
        boards,
        userId,
      ),
    ),
  );
}

/** For a page: the person's own list, or null for anything else. */
export async function findList(listId: string, userId: string) {
  if (!isId(listId)) return null;
  const [list] = await db
    .select({ id: lists.id, name: lists.name })
    .from(lists)
    .where(and(eq(lists.id, listId), eq(lists.userId, userId)))
    .limit(1);
  return list ?? null;
}

/** What the edit page needs to draw one source: its project and its chips. */
export type SourceShape = {
  id: string;
  projectId: string;
  key: string;
  name: string;
  properties: BoardData["properties"];
  members: BoardData["members"];
  former: BoardData["former"];
  rules: ViewFilters["rules"];
  /** The tasks its rules point at, live and archived. The picker asks for the rest. */
  ruleTasks: Searchable[];
};

export function sourceShape(source: StoredSource, board: ListBoard): SourceShape {
  const { rules } = sourceRules(source.filters, board);
  const pointed = new Set(tasksInRules(rules, board.properties));
  return {
    id: source.id,
    projectId: source.projectId,
    key: board.project.key,
    name: board.project.name,
    properties: board.properties,
    members: board.members,
    former: board.former,
    rules,
    ruleTasks: [...board.tasks, ...board.archived]
      .filter((t) => pointed.has(t.id))
      .map(({ id, number, key, title, position, archivedAt }) => ({
        id,
        number,
        key,
        title,
        position,
        archivedAt,
      })),
  };
}
