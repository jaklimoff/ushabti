/**
 * A GitHub project, read from the paginated GraphQL export in
 * `docs/github-project-export.graphql`.
 *
 * `gh project item-list` hands every field over as a plain string and carries
 * no parent, so a project with sub-issues comes in flat from it. This answer
 * carries what that file cannot: the options of every single select in
 * GitHub's order, the option each item holds, an issue's parent and whether
 * it is closed. It is an array of pages, one per hundred items, or one page.
 *
 * The Status options become the lists, every one of them, used or not. Every
 * other single select becomes a select of its own name. Nothing here knows
 * the name Priority: it is one more single select.
 *
 * Nothing here touches the database or the clock.
 */

import { isLink } from "../web-links";
import { GITHUB, leftField } from "./github";
import {
  MAX_CARDS,
  tooMany,
  type Dropped,
  type ExportFile,
  type Source,
  type SourceCard,
  type SourceLabel,
  type SourceList,
  type SourceMember,
  type SourceRead,
  type SourceSelect,
} from "./source";

/** The command the import page and the docs name. */
export const GH_PROJECT_COMMAND =
  "gh api graphql --paginate --slurp -F owner=<org> -F number=<number> -F query=@github-project-export.graphql";

/** Where the query sits, for a person who has not cloned the repository. */
export const GH_PROJECT_QUERY =
  "https://github.com/jaklimoff/ushabti/blob/main/docs/github-project-export.graphql";

/**
 * The same source as the item-list file, so a card taken from either is taken
 * once. Only the last sentence differs, because this file does carry the
 * parents, the closed state and every column.
 */
export const GITHUB_PROJECT: Source = {
  ...GITHUB,
  closing: ["The file never carries comments, linked pull requests, reviewers or milestones."],
};

type Raw = Record<string, unknown>;

function obj(value: unknown): Raw | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Raw) : null;
}

function nodes(value: unknown): Raw[] {
  const list = obj(value)?.nodes;
  return Array.isArray(list) ? list.map(obj).filter((v): v is Raw => v !== null) : [];
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** The project of one page, under an organisation or a user. */
function projectOf(page: unknown): Raw | null {
  const data = obj(obj(page)?.data);
  return obj(obj(data?.organization)?.projectV2) ?? obj(obj(data?.user)?.projectV2);
}

function pagesOf(file: ExportFile): unknown[] {
  return Array.isArray(file) ? file : [file];
}

/** A page, or an array of them, that holds a project's items. */
export function isGitHubProject(file: ExportFile): boolean {
  const pages = pagesOf(file);
  return pages.length > 0 && pages.every((page) => obj(obj(projectOf(page))?.items) !== null);
}

/** The words one people read for a field's own Status, in any case. */
const STATUS = "status";

/** The value kinds this reader cannot take, by the key GitHub puts them under. */
const LEFT_KEYS = ["text", "number", "date", "title"];

/** Reads a parsed file that `isGitHubProject` already knows. */
export function readGitHubProject(file: ExportFile): SourceRead {
  const projects = pagesOf(file).map(projectOf) as Raw[];
  const items = projects.flatMap((p) => nodes(p.items));
  if (items.length > MAX_CARDS) return { ok: false, said: tooMany(items.length) };

  /* The fields come with the first page; a later page may repeat them. */
  const fieldNodes = nodes(projects.find((p) => nodes(p.fields).length > 0)?.fields);
  const singles = fieldNodes
    .filter((f) => text(f.dataType) === "SINGLE_SELECT" && text(f.id) && text(f.name).trim())
    .map((f) => ({
      id: text(f.id),
      name: text(f.name).trim(),
      options: (Array.isArray(f.options) ? f.options : [])
        .map(obj)
        .filter((o): o is Raw => o !== null && !!text(o.id) && !!text(o.name).trim())
        .map((o) => ({ id: text(o.id), name: text(o.name).trim() })),
    }));
  const status = singles.find((f) => f.name.toLowerCase() === STATUS) ?? null;
  /* The title of an item comes as a text value of the field GitHub calls
     Title. It does come in, as the task's title, so it is not left behind. */
  const titles = new Set(
    fieldNodes.filter((f) => text(f.dataType) === "TITLE").map((f) => text(f.id)),
  );

  const lists: SourceList[] = (status?.options ?? []).map((o, at) => ({
    id: `status:${o.id}`,
    name: o.name,
    pos: at,
  }));
  /* Two fields of one name would land on one property, and a task holding
     both would carry two values of it. So they fold into one select, under
     the first one's id, with the options of both; the first value a task
     holds wins. */
  const selects: SourceSelect[] = [];
  const selectOf = new Map<string, { selectId: string; options: Set<string> }>();
  const byName = new Map<string, { select: SourceSelect; options: Set<string> }>();
  for (const f of singles) {
    if (f === status) continue;
    const word = f.name.toLowerCase();
    let held = byName.get(word);
    if (!held) {
      held = { select: { id: `field:${f.id}`, name: f.name, options: [] }, options: new Set() };
      byName.set(word, held);
      selects.push(held.select);
    }
    for (const o of f.options) {
      if (held.options.has(o.id)) continue;
      held.options.add(o.id);
      held.select.options.push({ id: `option:${o.id}`, name: o.name });
    }
    selectOf.set(f.id, { selectId: held.select.id, options: held.options });
  }

  const labels: SourceLabel[] = [];
  const members: SourceMember[] = [];
  const cards: SourceCard[] = [];
  const seen = new Set<string>();
  const left = new Set<string>();
  const dropped: Dropped = { unread: 0, linked: 0, reviewers: 0 };

  for (const item of items) {
    const c = obj(item.content);
    const kind = text(c?.__typename);
    if (!c || !kind) {
      dropped.unread += 1;
      continue;
    }
    const itemId = text(item.id);
    const url = isLink(text(c.url)) ? text(c.url) : "";
    const isDraft = kind === "DraftIssue" || !url;
    /* As the item-list reader names it, so a card taken by either file is
       the same card to the next import. */
    const id = isDraft ? itemId : url;
    if (!id || seen.has(id)) continue;
    seen.add(id);

    let listId: string | null = null;
    const values: Record<string, string> = {};
    for (const value of nodes(item.fieldValues)) {
      const field = obj(value.field);
      const fieldId = text(field?.id);
      if (!fieldId) continue;
      if (typeof value.optionId === "string") {
        if (status && fieldId === status.id) {
          if (status.options.some((o) => o.id === value.optionId)) {
            listId = `status:${value.optionId}`;
          }
        } else {
          const select = selectOf.get(fieldId);
          if (select?.options.has(value.optionId) && !values[select.selectId]) {
            values[select.selectId] = `option:${value.optionId}`;
          }
        }
      } else if (titles.has(fieldId)) {
        continue;
      } else if (LEFT_KEYS.some((key) => value[key] !== null && value[key] !== undefined)) {
        const name = text(field?.name).trim();
        if (name) left.add(name);
      }
    }

    const labelIds: string[] = [];
    for (const label of nodes(c.labels)) {
      const name = text(label.name).trim();
      if (!name) continue;
      const labelId = `label:${name}`;
      if (!labels.some((l) => l.id === labelId)) labels.push({ id: labelId, name });
      if (!labelIds.includes(labelId)) labelIds.push(labelId);
    }

    const memberIds: string[] = [];
    for (const who of nodes(c.assignees)) {
      const login = text(who.login).trim();
      if (!login) continue;
      const memberId = `login:${login}`;
      /* The name a person gave GitHub is the one most likely to be their
         name here too; the login is what is left when they gave none. */
      const name = text(who.name).trim() || login;
      if (!members.some((m) => m.id === memberId)) members.push({ id: memberId, name });
      if (!memberIds.includes(memberId)) memberIds.push(memberId);
    }

    const repo = text(obj(c.repository)?.nameWithOwner);
    const number = typeof c.number === "number" ? c.number : null;
    const state = text(c.state);
    const parent = text(obj(c.parent)?.url);
    cards.push({
      id,
      shortLink: !isDraft && repo && number !== null ? `${repo}#${number}` : itemId,
      name: text(c.title).trim(),
      desc: text(c.body),
      listId,
      pos: cards.length,
      link: isDraft ? null : url,
      due: null,
      closed: item.isArchived === true || state === "CLOSED" || state === "MERGED",
      labelIds,
      memberIds,
      checklist: [],
      comments: [],
      parentId: parent || null,
      selects: values,
    });
  }

  for (const name of left) dropped[leftField(name)] = 1;

  const total = Math.max(
    items.length,
    ...projects.map((p) => {
      const n = obj(p.items)?.totalCount;
      return typeof n === "number" ? n : 0;
    }),
  );
  const warning =
    items.length < total
      ? `This file holds ${items.length} of the project's ${total} items. Run the command again with --paginate --slurp to bring them all.`
      : null;

  const title = text(projects[0]?.title).trim();
  return {
    ok: true,
    board: {
      source: GITHUB_PROJECT,
      name: title || "A GitHub project",
      lists,
      labels,
      members,
      selects,
      cards,
      dropped,
      warning,
    },
  };
}
