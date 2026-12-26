import { isSelect, type ImportPreviewDTO, type ImportRowDTO } from "@/lib/types";
import type { Dropped, Source, SourceBoard, SourceCard } from "./source";
import {
  MAX_CHECKLIST_ITEM,
  MAX_COMMENT,
  MAX_DESCRIPTION,
  MAX_OPTION_NAME,
  MAX_TITLE,
} from "../limits";
import { cutText } from "../cut-text";
import { namesSaid } from "../names-said";

/**
 * What an import will do, worked out before anything is written.
 *
 * The preview draws this and the write obeys it, so the page cannot promise
 * one thing and the database do another: both call `planImport` with the same
 * file and the same answer from the owner. It reads no database and no clock
 * — the project's shape is an argument — so the whole mapping is a unit test.
 *
 * A list becomes an option, never a property. Where a name matches, the
 * import writes into what the project already has; where it does not, it adds
 * one option beside them. Nothing on a task is hardcoded here either: the
 * three properties below are found by name and made only when the project has
 * none of that name.
 */

/** The properties an import writes into, by name. A missing one is made. */
export const LABELS_PROPERTY = "Labels";
export const DUE_PROPERTY = "Due";
export const ASSIGNEE_PROPERTY = "Assignee";
export const LINK_PROPERTY = "Link";

export type ShapeProperty = {
  id: string;
  name: string;
  type: string;
  options: { id: string; name: string }[];
};

/** The board as it is today, as far as an import has to know it. */
export type ProjectShape = {
  properties: ShapeProperty[];
  members: { id: string; name: string }[];
  /** The property the main view makes its columns from, or null. */
  groupPropertyId: string | null;
  /** `sourceId` of every card this project took from an earlier import of
   * the same source. An id of another source is another card. */
  already: Set<string>;
  /** The task each of those cards became, by `sourceId`, so a new part can
   * find a parent an earlier import brought. Absent, nothing is found. */
  taken?: Map<string, string>;
};

/** What the owner changed on the preview. Everything here has a proposal. */
export type MappingAsk = {
  /** Which property the lists become options of. */
  groupPropertyId?: string | null;
  /** Source list id → an option of that property, or null for a new one. */
  lists?: Record<string, string | null>;
  /** Source label id → an option of Labels, or null for a new one. */
  labels?: Record<string, string | null>;
  /** Source select id → source option id → an option of the select it lands
   * on, or null for a new one. */
  selects?: Record<string, Record<string, string | null>>;
  /** Bring the archived cards in, archived. Off unless somebody says so. */
  archived?: boolean;
};

/** A property this import writes into. `id` is null while it is still to be made. */
export type PlanProperty = { id: string | null; name: string; making: boolean };

/** One list or one label, and the option it lands on. */
export type PlanOption = {
  sourceId: string;
  name: string;
  /** How many cards of this import wear it. */
  cards: number;
  /** The option it goes to, or null when the import adds one. */
  optionId: string | null;
  /** What that option is called, which is the name when it is new. */
  optionName: string;
  making: boolean;
};

export type PlanTask = {
  sourceId: string;
  /** How to find the card it came from again, such as Trello's short code. */
  sourceKey: string;
  title: string;
  description: string;
  /** Null for a card with no column: the group property stays empty. */
  listId: string | null;
  labelIds: string[];
  /** `YYYY-MM-DD` in UTC, or null. */
  due: string | null;
  /** A member of this project, matched by name, or null. */
  assigneeId: string | null;
  /** The item's address on the other side, or null. */
  link: string | null;
  archived: boolean;
  checklist: { text: string; done: boolean }[];
  comments: { body: string }[];
  /** `SourceSelect` id → the id of the option the card holds. */
  selects: Record<string, string>;
  /** The task this one becomes a part of: another task of this import by its
   * `sourceId`, or a task an earlier import made, by `taskId`. */
  parent: { sourceId: string; taskId: string | null } | null;
};

/** A single choice of the source, the select it lands on and its options. */
export type PlanSelect = {
  sourceId: string;
  property: PlanProperty;
  options: PlanOption[];
  /** How many tasks of this import hold a value of it. None, nothing is made. */
  cards: number;
};

/** The parts this import puts under a parent, and the links it leaves out. */
export type PlanParents = {
  parts: number;
  parents: number;
  /** A parent that is not an item of this file. */
  outside: number;
  /** A parent that is itself a part: one level is all a board holds. */
  deeper: number;
  /** A parent in the file that stays behind, archived. */
  behind: number;
};

export type Plan = {
  source: Source;
  board: string;
  group: PlanProperty;
  labelsProperty: PlanProperty;
  dueProperty: PlanProperty;
  assigneeProperty: PlanProperty;
  linkProperty: PlanProperty;
  lists: PlanOption[];
  labels: PlanOption[];
  selects: PlanSelect[];
  parents: PlanParents;
  /** The cards that become tasks, in the order they will be written. */
  tasks: PlanTask[];
  /** Cards this board took on an earlier import and will not take again. */
  already: number;
  archived: { inFile: number; coming: boolean };
  /** The source's names, split by whether this board has somebody of that name. */
  people: { matched: string[]; named: string[] };
  /** Cards that carried more than one member. Only the first one comes. */
  extraMembers: number;
  /** Titles, descriptions, checklist items and comments longer than a task holds. */
  cut: number;
  dropped: Dropped;
  /** Said before anything else on the preview, or null. */
  warning: string | null;
};

/* ------------------------------------------------------------------ */

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The property of this name and type, or null. A name matches either case. */
function propertyNamed(shape: ProjectShape, name: string, type: string): ShapeProperty | null {
  return shape.properties.find((p) => p.type === type && same(p.name, name)) ?? null;
}

function found(property: ShapeProperty | null, name: string): PlanProperty {
  return property
    ? { id: property.id, name: property.name, making: false }
    : { id: null, name, making: true };
}

/**
 * The property the columns come from.
 *
 * The owner's pick wins, then the main view's grouping property, then any
 * select the board has. A board with no select at all gets one called Status
 * — the same word a new project starts with, and an ordinary property the
 * owner can rename the moment the import is over.
 */
function groupProperty(shape: ProjectShape, ask: MappingAsk): PlanProperty {
  const selects = shape.properties.filter((p) => isSelect(p.type));
  const asked = ask.groupPropertyId
    ? (selects.find((p) => p.id === ask.groupPropertyId) ?? null)
    : null;
  const chosen = asked ?? selects.find((p) => p.id === shape.groupPropertyId) ?? selects[0] ?? null;
  return found(chosen, "Status");
}

/**
 * A name with case, spaces and hyphens taken out, so "To Do", "to-do" and
 * "TODO" all read "todo". A space or a hyphen between two digits stays: "1-1"
 * and "11" are two versions, not one. A name of only spaces and hyphens reads
 * empty, and an empty word meets nothing.
 */
export function looseName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, (gap, at: number, all: string) =>
      /\d/.test(all[at - 1] ?? "") && /\d/.test(all[at + gap.length] ?? "") ? gap : "",
    );
}

/**
 * The option of this property that already carries this name, or null.
 *
 * The same name wins over one that is only the same without spaces and
 * hyphens, so a board with both "Todo" and "To Do" keeps each list apart.
 */
export function optionNamed(options: { id: string; name: string }[], name: string) {
  const exact = options.find((o) => same(o.name, name));
  if (exact) return exact;
  const word = looseName(name);
  if (!word) return null;
  return options.find((o) => looseName(o.name) === word) ?? null;
}

/**
 * Where one name lands: an option the owner named, the one that matches, or
 * a new one.
 *
 * An id the owner sends that is not an option of this property is not an
 * answer, so it falls back to the proposal rather than being refused: the
 * property may have changed under the preview, and an import that stops
 * halfway on a stale id helps nobody.
 */
function landing(
  property: PlanProperty,
  shape: ProjectShape,
  name: string,
  asked: Record<string, string | null> | undefined,
  sourceId: string,
): { optionId: string | null; optionName: string } {
  const options = property.id
    ? (shape.properties.find((p) => p.id === property.id)?.options ?? [])
    : [];
  const pick = asked?.[sourceId];
  if (pick === null) return { optionId: null, optionName: name };
  if (typeof pick === "string") {
    const option = options.find((o) => o.id === pick);
    if (option) return { optionId: option.id, optionName: option.name };
  }
  const match = optionNamed(options, name);
  return match
    ? { optionId: match.id, optionName: match.name }
    : { optionId: null, optionName: name };
}

/** The date part of a source's moment, in UTC, or null. */
export function dueDate(raw: string | null): string | null {
  if (!raw) return null;
  const at = new Date(raw);
  return Number.isNaN(at.getTime()) ? null : at.toISOString().slice(0, 10);
}

/** One comment of the source, written as the importer with its author named. */
export function commentBody(source: Source, author: string, body: string): string {
  return cutText(`${source.wrote(author)}\n\n${body}`, MAX_COMMENT);
}

/**
 * The task each card of one source became, by its `sourceId`, as the feed
 * says. A card brought twice by two imports keeps the first task.
 */
export function takenOf(
  lines: { taskId: string | null; data: unknown }[],
  source: string,
): Map<string, string> {
  const taken = new Map<string, string>();
  for (const line of lines) {
    const data = (line.data ?? {}) as { source?: unknown; sourceId?: unknown };
    if (data.source !== source || typeof data.sourceId !== "string" || !line.taskId) continue;
    if (!taken.has(data.sourceId)) taken.set(data.sourceId, line.taskId);
  }
  return taken;
}

/**
 * Which part goes under which parent, one level deep.
 *
 * A link counts only when its parent is an item of this file. A parent that
 * is itself a part is a second level, so that link is left out and the top
 * one kept: an epic keeps its stories, and a story's own sub-issues come in
 * loose. A parent that stays behind archived leaves its part loose too.
 */
function parentsOf(
  board: SourceBoard,
  coming: SourceCard[],
  taken: Map<string, string>,
): { of: Map<string, PlanTask["parent"]>; counts: PlanParents } {
  const inFile = new Map(board.cards.map((c) => [c.id, c]));
  const linked = (c: SourceCard) =>
    c.parentId !== null && c.parentId !== c.id && inFile.has(c.parentId);
  const comingIds = new Set(coming.map((c) => c.id));
  const of = new Map<string, PlanTask["parent"]>();
  const counts: PlanParents = { parts: 0, parents: 0, outside: 0, deeper: 0, behind: 0 };
  const under = new Set<string>();
  for (const card of coming) {
    if (card.parentId === null) continue;
    if (!linked(card)) {
      counts.outside += 1;
      continue;
    }
    const parent = inFile.get(card.parentId)!;
    if (linked(parent)) {
      counts.deeper += 1;
      continue;
    }
    const taskId = comingIds.has(parent.id) ? null : (taken.get(parent.id) ?? undefined);
    if (taskId === undefined) {
      counts.behind += 1;
      continue;
    }
    of.set(card.id, { sourceId: parent.id, taskId });
    counts.parts += 1;
    under.add(parent.id);
  }
  counts.parents = under.size;
  return { of, counts };
}

/**
 * The `sourceId` of every card the feed says this project took from one
 * source.
 *
 * Read per source, because an id is only an id inside the source that gave
 * it: a Trello card and an item of another board may carry the same one.
 */
export function alreadyOf(lines: { data: unknown }[], source: string): Set<string> {
  const already = new Set<string>();
  for (const line of lines) {
    const data = (line.data ?? {}) as { source?: unknown; sourceId?: unknown };
    if (data.source === source && typeof data.sourceId === "string") already.add(data.sourceId);
  }
  return already;
}

/**
 * Works out what the import will do.
 *
 * Every card of the file is looked at, so the counts on the preview are the
 * counts of the write. A card this board already holds is left out here and
 * nowhere else: that is the whole of "nothing twice".
 */
export function planImport(board: SourceBoard, shape: ProjectShape, ask: MappingAsk = {}): Plan {
  const group = groupProperty(shape, ask);
  const labelsProperty = found(
    propertyNamed(shape, LABELS_PROPERTY, "multi_select"),
    LABELS_PROPERTY,
  );
  const dueProperty = found(propertyNamed(shape, DUE_PROPERTY, "date"), DUE_PROPERTY);
  const assigneeProperty = found(
    propertyNamed(shape, ASSIGNEE_PROPERTY, "person"),
    ASSIGNEE_PROPERTY,
  );
  const linkProperty = found(propertyNamed(shape, LINK_PROPERTY, "link"), LINK_PROPERTY);

  const archived = ask.archived === true;
  const coming = board.cards.filter((c) => (archived || !c.closed) && !shape.already.has(c.id));

  const byName = new Map(shape.members.map((m) => [m.name.trim().toLowerCase(), m.id]));
  const memberName = new Map(board.members.map((m) => [m.id, m.name]));
  const parents = parentsOf(board, coming, shape.taken ?? new Map());
  const matched = new Set<string>();
  const named = new Set<string>();
  let extraMembers = 0;
  /* Every text longer than the routes take is cut where they cut, and the
     preview says how many, so nobody finds a short description later. */
  let cut = 0;
  const fit = (text: string, max: number) => {
    if (text.length > max) cut += 1;
    return cutText(text, max);
  };

  const tasks: PlanTask[] = coming.map((card) => {
    const first = card.memberIds[0];
    if (card.memberIds.length > 1) extraMembers += card.memberIds.length - 1;
    const who = first ? (memberName.get(first) ?? null) : null;
    const assigneeId = who ? (byName.get(who.trim().toLowerCase()) ?? null) : null;
    if (who) (assigneeId ? matched : named).add(who);

    /* A person we cannot match is not made and not lost: their name goes on
       the last line of the description, where a reader will find it. So a
       long description is cut before that line, never through it. */
    const assigned = who && !assigneeId ? board.source.assigned(who) : null;
    const description = assigned
      ? cutText(
          `${fit(card.desc, Math.max(0, MAX_DESCRIPTION - assigned.length - 2))}\n\n${assigned}`.trim(),
          MAX_DESCRIPTION,
        )
      : fit(card.desc, MAX_DESCRIPTION);

    return {
      sourceId: card.id,
      sourceKey: card.shortLink,
      /* A card with nothing in the name box is still a card. */
      title: fit(card.name || board.source.untitled, MAX_TITLE),
      description,
      listId: card.listId,
      labelIds: card.labelIds,
      due: dueDate(card.due),
      assigneeId,
      link: card.link,
      archived: card.closed,
      /* Cut where the routes cut, so no item is one the panel refuses to save. */
      checklist: card.checklist.map((item) => ({
        ...item,
        text: fit(item.text, MAX_CHECKLIST_ITEM),
      })),
      comments: card.comments.map((c) => {
        if (`${board.source.wrote(c.author)}\n\n${c.text}`.length > MAX_COMMENT) cut += 1;
        return { body: commentBody(board.source, c.author, c.text) };
      }),
      selects: card.selects,
      parent: parents.of.get(card.id) ?? null,
    };
  });

  const count = (of: (task: PlanTask) => boolean) => tasks.filter(of).length;

  const row = (
    property: PlanProperty,
    asked: Record<string, string | null> | undefined,
    of: { id: string; name: string },
    cards: number,
  ): PlanOption => {
    /* Cut before the match, so a long name finds the option it was cut to. */
    const name = cutText(of.name, MAX_OPTION_NAME);
    const at = landing(property, shape, name, asked, of.id);
    return { sourceId: of.id, name, cards, ...at, making: at.optionId === null };
  };

  const lists = board.lists.map((list) =>
    row(
      group,
      ask.lists,
      list,
      count((task) => task.listId === list.id),
    ),
  );
  const labels = board.labels.map((label) =>
    row(
      labelsProperty,
      ask.labels,
      label,
      count((task) => task.labelIds.includes(label.id)),
    ),
  );

  /* A select of the name the columns already come from would write the
     column twice, so the column wins and that select stays behind. */
  const selects: PlanSelect[] = board.selects
    .map((select) => {
      const property = found(propertyNamed(shape, select.name, "select"), select.name);
      const holds = (task: PlanTask) => Object.hasOwn(task.selects, select.id);
      return {
        sourceId: select.id,
        property,
        options: select.options.map((option) =>
          row(
            property,
            ask.selects?.[select.id],
            option,
            count((task) => holds(task) && task.selects[select.id] === option.id),
          ),
        ),
        cards: count(holds),
      };
    })
    .filter((select) => !select.property.id || select.property.id !== group.id);

  return {
    source: board.source,
    board: board.name,
    group,
    labelsProperty,
    dueProperty,
    assigneeProperty,
    linkProperty,
    lists,
    labels,
    selects,
    parents: parents.counts,
    tasks,
    already: board.cards.filter((c) => shape.already.has(c.id)).length,
    archived: { inFile: board.cards.filter((c) => c.closed).length, coming: archived },
    people: { matched: [...matched], named: [...named] },
    extraMembers,
    cut,
    dropped: board.dropped,
    warning: board.warning,
  };
}

/**
 * What will not come, in sentences.
 *
 * The preview says it out loud rather than listing every key a source has: a
 * count of a thing somebody will miss is worth reading, and a zero is not, so
 * nothing that is not in the file gets a line.
 */
export function droppedSaid(plan: Plan): string[] {
  const said: string[] = [...plan.source.leftBehind(plan.dropped)];
  const line = (n: number, one: string, many: string) => {
    if (n > 0) said.push(`${n} ${n === 1 ? one : many}`);
  };
  /* Two lists of one name become one column, because an option is a name on
     this board and two columns called Done cannot be told apart on a card, in
     a filter or by the next import. It is said here rather than left to be
     discovered on the board. */
  for (const [name, count] of sharedNames(plan.lists)) {
    said.push(`${count} lists are called “${name}”. They become one column.`);
  }
  for (const [name, count] of sharedNames(plan.labels.filter((label) => label.cards > 0))) {
    said.push(`${count} labels are called “${name}”. They become one option.`);
  }
  line(
    plan.labels.filter((label) => label.cards === 0).length,
    "label is on no card and does not come.",
    "labels are on no card and do not come.",
  );
  const { outside, deeper, behind } = plan.parents;
  const loose = outside + deeper + behind;
  if (loose > 0) {
    const why = [
      outside > 0
        ? `${outside} ${outside === 1 ? "names" : "name"} a parent outside this file`
        : "",
      deeper > 0 ? `${deeper} would be a second level` : "",
      behind > 0 ? `${behind} ${behind === 1 ? "has its" : "have their"} parent stay behind` : "",
    ].filter(Boolean);
    said.push(
      `${loose} ${loose === 1 ? "part comes" : "parts come"} without a parent: ${namesSaid(why)}.`,
    );
  }
  line(
    plan.extraMembers,
    "card names a second person; only the first one comes.",
    "cards name a second person; only the first one comes.",
  );
  line(
    plan.cut,
    "text is longer than a task holds, and is cut to fit.",
    "texts are longer than a task holds, and are cut to fit.",
  );
  if (!plan.archived.coming && plan.archived.inFile > 0) {
    said.push(
      `${plan.archived.inFile} archived ${plan.archived.inFile === 1 ? "card stays" : "cards stay"} behind. Turn the switch on to bring ${plan.archived.inFile === 1 ? "it" : "them"} in, archived.`,
    );
  }
  said.push(...plan.source.closing);
  return said;
}

/**
 * The plan as the preview page reads it: counts, and never the cards.
 *
 * The browser already holds the file, so sending two thousand tasks back
 * would be the whole import twice. It sends the same answer to the import
 * route instead, and the server plans it again from the file.
 */
export function previewOf(plan: Plan): ImportPreviewDTO {
  const row = (option: PlanOption): ImportRowDTO => ({
    sourceId: option.sourceId,
    name: option.name,
    cards: option.cards,
    optionId: option.optionId,
    optionName: option.optionName,
    making: option.making,
  });
  return {
    source: plan.source.word,
    board: plan.board,
    group: { propertyId: plan.group.id, name: plan.group.name, making: plan.group.making },
    /* Link only when a task carries one, so a file with no addresses does
       not promise a property the write will never make. */
    properties: [
      plan.labelsProperty,
      plan.dueProperty,
      plan.assigneeProperty,
      ...(plan.tasks.some((task) => task.link !== null) ? [plan.linkProperty] : []),
      ...plan.selects.filter((select) => select.cards > 0).map((select) => select.property),
    ].map((p) => ({
      name: p.name,
      making: p.making,
    })),
    lists: plan.lists.map(row),
    /* Only the labels a card wears. The write makes an option for those and
       for no others, so the preview must not offer a chooser for the rest. */
    labels: plan.labels.filter((label) => label.cards > 0).map(row),
    /* Only the selects the write makes or writes into, each with every
       option of the source, as the lists are, because the write adds every
       one of them. */
    selects: plan.selects
      .filter((select) => select.cards > 0)
      .map((select) => ({
        sourceId: select.sourceId,
        propertyId: select.property.id,
        name: select.property.name,
        making: select.property.making,
        options: select.options.map(row),
      })),
    tasks: { coming: plan.tasks.length, already: plan.already },
    parents: { parts: plan.parents.parts, parents: plan.parents.parents },
    columnless: plan.tasks.filter((task) => task.listId === null).length,
    archived: plan.archived,
    people: plan.people,
    dropped: droppedSaid(plan),
    warning: plan.warning,
  };
}

/**
 * The names more than one new option is wanted under, and how many want each.
 *
 * Only the rows that are making something: two lists both landing on an
 * option the board already has are not sharing a new name, they are agreeing
 * about an old one, which is what the preview shows anyway.
 */
function sharedNames(rows: PlanOption[]): [string, number][] {
  const counts = new Map<string, { name: string; count: number }>();
  for (const row of rows) {
    if (!row.making) continue;
    const word = row.name.trim().toLowerCase();
    const held = counts.get(word);
    if (held) held.count += 1;
    else counts.set(word, { name: row.name, count: 1 });
  }
  return [...counts.values()].filter((one) => one.count > 1).map((one) => [one.name, one.count]);
}
