/**
 * What the search palette offers besides a task: the tasks opened lately,
 * the views, the pages, the person's other projects and New task.
 *
 * Everything here is matched by name in the browser, from what the board and
 * the sidebar already hold, so the palette sends no request for it. The task
 * search stays `searchTasks()`'s; this module only puts its hits first.
 */

import type { SearchHit, Searchable } from "./search";
import type { ViewDTO } from "./types";

/** The pages a project has besides its board, in the top bar's order. */
export type PageName = "inbox" | "archived" | "changelog" | "settings";

export type Jump =
  /* `openedAt` is the moment this browser opened it, on a row of "Opened
     lately" only, and null when the list was stored before it kept one. */
  | { kind: "task"; hit: SearchHit; openedAt?: string | null }
  | { kind: "view"; view: Pick<ViewDTO, "id" | "name" | "kind" | "isDefault"> }
  /* `fresh` is a count the row carries as a badge: the Inbox's new lines. */
  | { kind: "page"; page: PageName; name: string; href: string; fresh: number | null }
  | { kind: "project"; id: string; name: string; key: string; href: string }
  | { kind: "action"; action: "new"; name: string };

export type SectionId = "recent" | "tasks" | "views" | "goto" | "actions";

export type JumpSection = {
  id: SectionId;
  title: string;
  /** A number the heading carries, or null when it carries none. */
  count: number | null;
  rows: Jump[];
};

export const SECTION_TITLE: Record<SectionId, string> = {
  recent: "Opened lately",
  tasks: "Tasks",
  views: "Views",
  goto: "Go to",
  actions: "Actions",
};

/** How many tasks "Opened lately" shows. */
export const RECENT_SHOWN = 3;

/** How many it keeps, so a deleted one leaves the next one to show. */
const RECENT_KEPT = 10;

const RECENT_KEY = "ushabti:opened:";

export function recentKey(projectId: string): string {
  return RECENT_KEY + projectId;
}

/** One task this browser opened, and when. An old list kept no moment. */
export type Opened = { id: string; at: string | null };

/** A task opened lately, as a hit with the moment it was opened. */
export type RecentHit = SearchHit & { openedAt: string | null };

/**
 * The tasks a browser opened in one project, newest first. What is stored is
 * the browser's and not ours, so anything that is not a list reads as nothing
 * opened rather than taking the palette down. A list stored before the moment
 * was kept holds bare ids, and those read as opened at no known time.
 */
export function readRecent(raw: string | null): Opened[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const list: Opened[] = [];
    for (const item of parsed) {
      const one = openedOf(item);
      if (!one || seen.has(one.id)) continue;
      seen.add(one.id);
      list.push(one);
      if (list.length === RECENT_KEPT) break;
    }
    return list;
  } catch {
    return [];
  }
}

function openedOf(item: unknown): Opened | null {
  if (typeof item === "string") return item ? { id: item, at: null } : null;
  if (!item || typeof item !== "object") return null;
  const { id, at } = item as { id?: unknown; at?: unknown };
  if (typeof id !== "string" || id === "") return null;
  const known = typeof at === "string" && !Number.isNaN(new Date(at).getTime());
  return { id, at: known ? at : null };
}

/** One more opened task, at the front, named once. */
export function addRecent(list: readonly Opened[], id: string, at: string): Opened[] {
  return [{ id, at }, ...list.filter((was) => was.id !== id)].slice(0, RECENT_KEPT);
}

/**
 * The opened tasks still on the board, live or archived, as hits. A task that
 * was deleted is on neither list, so it is left out and the next one shows.
 */
export function recentHits(list: readonly Opened[], tasks: readonly Searchable[]): RecentHit[] {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const hits: RecentHit[] = [];
  for (const { id, at } of list) {
    const task = byId.get(id);
    if (task) hits.push({ task, snippet: null, openedAt: at });
    if (hits.length === RECENT_SHOWN) break;
  }
  return hits;
}

/** Storage can be missing, full or forbidden; the palette opens all the same. */
export function loadRecent(projectId: string): Opened[] {
  try {
    return readRecent(window.localStorage.getItem(recentKey(projectId)));
  } catch {
    return [];
  }
}

export function saveRecent(projectId: string, taskId: string, at = new Date().toISOString()): void {
  try {
    const key = recentKey(projectId);
    const next = addRecent(readRecent(window.localStorage.getItem(key)), taskId, at);
    window.localStorage.setItem(key, JSON.stringify(next));
  } catch {
    /* A browser that keeps nothing has nothing opened lately. */
  }
}

/** Whether a name holds every word typed. The words are already lower case. */
export function namedBy(name: string, words: readonly string[]): boolean {
  const lower = name.toLowerCase();
  return words.every((word) => lower.includes(word));
}

/** The quiet line the pane draws for a row that is not a task. */
export function jumpSays(jump: Jump): string {
  switch (jump.kind) {
    case "task":
      return `Enter opens ${jump.hit.task.key}.`;
    case "view":
      return `Enter opens the view ${jump.view.name}.`;
    case "page":
      return `Enter goes to ${jump.name}.`;
    case "project":
      return `Enter opens the board of ${jump.name}.`;
    case "action":
      return "Enter opens a new task where the n key would.";
  }
}

/**
 * The rows of the palette, under their headings, in the order the arrows walk
 * them. With no words: what was opened lately, the views, the pages and the
 * actions. With words: the tasks first, then every view, page, other project
 * and action whose name holds every word. A heading with no rows is left out.
 */
export function jumpSections({
  words,
  recent,
  hits,
  total,
  views,
  pages,
  projects,
  actions,
}: {
  words: readonly string[];
  recent: RecentHit[];
  hits: SearchHit[];
  total: number;
  views: readonly Pick<ViewDTO, "id" | "name" | "kind" | "isDefault">[];
  pages: Extract<Jump, { kind: "page" }>[];
  projects: Extract<Jump, { kind: "project" }>[];
  actions: Extract<Jump, { kind: "action" }>[];
}): JumpSection[] {
  const asking = words.length > 0;
  const named = <T extends { name: string }>(rows: readonly T[]) =>
    asking ? rows.filter((row) => namedBy(row.name, words)) : [...rows];
  const shownViews = named(views);
  const sections: JumpSection[] = [
    asking
      ? {
          id: "tasks",
          title: SECTION_TITLE.tasks,
          count: total,
          rows: hits.map((hit) => ({ kind: "task", hit })),
        }
      : {
          id: "recent",
          title: SECTION_TITLE.recent,
          count: null,
          rows: recent.map(({ openedAt, ...hit }) => ({ kind: "task", hit, openedAt })),
        },
    {
      id: "views",
      title: SECTION_TITLE.views,
      count: shownViews.length,
      rows: shownViews.map((view) => ({ kind: "view", view })),
    },
    {
      id: "goto",
      title: SECTION_TITLE.goto,
      count: null,
      /* Another project is somewhere to go, so it sits with the pages, and
         only once somebody types: with no words "Go to" is this project's. */
      rows: [...named(pages), ...(asking ? named(projects) : [])],
    },
    { id: "actions", title: SECTION_TITLE.actions, count: null, rows: named(actions) },
  ];
  return sections.filter((section) => section.rows.length > 0);
}

/** A row's id, unique across the sections. */
export function jumpId(jump: Jump): string {
  switch (jump.kind) {
    case "task":
      return `task:${jump.hit.task.id}`;
    case "view":
      return `view:${jump.view.id}`;
    case "page":
      return `page:${jump.page}`;
    case "project":
      return `project:${jump.id}`;
    case "action":
      return `action:${jump.action}`;
  }
}
