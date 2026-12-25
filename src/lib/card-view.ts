import { formatDate } from "./board";
import { todayIn } from "./day";
import { linkLabel, linksOf } from "./web-links";
import {
  CARD_BUILTIN_NAME,
  CARD_BUILTINS,
  CARD_PLACES,
  type CardBuiltin,
  type CardKind,
  type CardMode,
  type CardPlace,
  type CardRow,
  type CardView,
  type FormerDTO,
  GROUPED_KINDS,
  isSelect,
  type MemberDTO,
  type PropertyDTO,
  type PropertyType,
  type TaskDTO,
} from "./types";
import { personName, personOf, type Person } from "./people";
import { isShown } from "./when";
import { readOptionIcon, type OptionIcon } from "./option-icons";
import { readHex } from "./colors";
import { cutText } from "./cut-text";
import { rowOrder, type RowRanks } from "./row-order";

/**
 * What a card carries, and how.
 *
 * Nothing here names Status, Priority or a due date. A row holds an id — a
 * property, or one of the parts a task has of its own — and its kind says
 * which modes it offers and how the card draws it. Adding a property type
 * means adding a line to `KIND_OF_TYPE`, and nothing else.
 *
 * The words the card view is made of live in `types.ts`, beside the DTO that
 * carries them. What they mean lives here.
 */

/* ------------------------------------------------------------------ */
/* Kinds                                                               */
/* ------------------------------------------------------------------ */

/** Two property types that read the same way on a card share a kind. */
export const KIND_OF_TYPE: Record<PropertyType, CardKind> = {
  select: "select",
  multi_select: "select",
  person: "person",
  date: "date",
  checkbox: "flag",
  text: "text",
  number: "text",
  link: "link",
  relation: "tasks",
  iteration: "select",
};

export const KIND_OF_BUILTIN: Record<CardBuiltin, CardKind> = {
  _key: "id",
  _title: "title",
  _desc: "desc",
  _parent: "parent",
  _checklist: "checklist",
  _parts: "parts",
  _comments: "comments",
  _created: "stamp",
  _updated: "stamp",
};

/**
 * The modes a kind offers, in the order the panel shows them. The first one is
 * what the row reads as until somebody says otherwise.
 */
export const MODES_FOR_KIND: Record<CardKind, { id: CardMode; label: string }[]> = {
  select: [
    { id: "both", label: "Both" },
    { id: "fill", label: "Filled" },
    { id: "colour", label: "Colour" },
    { id: "text", label: "Text" },
  ],
  person: [
    { id: "avatar", label: "Avatar" },
    { id: "text", label: "Name" },
    { id: "both", label: "Both" },
  ],
  id: [
    { id: "text", label: "Plain" },
    { id: "boxed", label: "Boxed" },
  ],
  date: [
    { id: "text", label: "Plain" },
    { id: "boxed", label: "Boxed" },
  ],
  flag: [
    { id: "text", label: "Plain" },
    { id: "boxed", label: "Boxed" },
    { id: "icon", label: "Icon" },
  ],
  text: [
    { id: "text", label: "Plain" },
    { id: "boxed", label: "Boxed" },
  ],
  link: [
    { id: "text", label: "Plain" },
    { id: "boxed", label: "Boxed" },
  ],
  tasks: [
    { id: "text", label: "Plain" },
    { id: "boxed", label: "Boxed" },
  ],
  desc: [
    { id: "two", label: "2 lines" },
    { id: "one", label: "1 line" },
  ],
  checklist: [
    { id: "bar", label: "Bar" },
    { id: "text", label: "Count" },
  ],
  parts: [
    { id: "bar", label: "Bar" },
    { id: "text", label: "Count" },
  ],
  parent: [
    { id: "text", label: "Plain" },
    { id: "boxed", label: "Boxed" },
  ],
  comments: [{ id: "text", label: "Count" }],
  stamp: [
    { id: "text", label: "Plain" },
    { id: "boxed", label: "Boxed" },
  ],
  title: [{ id: "fixed", label: "Always the task title" }],
};

/**
 * The edge is a stripe of colour, so only a row that has colours of its own can
 * take it. Everything else would paint a stripe of nothing.
 */
export function canEdge(kind: CardKind): boolean {
  return kind === "select" || kind === "person";
}

export function isMode(kind: CardKind, mode: unknown): mode is CardMode {
  return MODES_FOR_KIND[kind].some((m) => m.id === mode);
}

function firstMode(kind: CardKind): CardMode {
  return MODES_FOR_KIND[kind][0].id;
}

/** The mode the edge forces: a stripe reads as one colour and nothing else. */
function edgeMode(kind: CardKind): CardMode {
  return kind === "person" ? "avatar" : "colour";
}

/**
 * Where a row sits when nobody has said — a property added long after somebody
 * arranged the card. The footer is the quiet end, which is where a newcomer
 * belongs: it joins the card, and it joins it without shouting.
 */
export function fallbackRow(kind: CardKind): CardRow {
  switch (kind) {
    case "id":
      return { place: "headerL", mode: "text" };
    case "title":
      return { place: "title", mode: "fixed" };
    case "desc":
      return { place: "off", mode: "two" };
    case "checklist":
    case "parts":
      return { place: "footerL", mode: "bar" };
    case "comments":
      return { place: "footerL", mode: "text" };
    /* Under the title, which is what it names the task a part of. A card
       arranged before the row existed gets it there too: a part that does
       not say whose it is reads as a loose task. */
    case "parent":
      return { place: "body", mode: "text" };
    case "person":
      return { place: "headerR", mode: "avatar" };
    /* A link is something a person opens the task for. The card stays quiet
       until somebody asks it to say one. */
    case "link":
    case "tasks":
      return { place: "off", mode: "text" };
    /* Every task has both days, so a card that drew them unasked would grow
       two chips on every card at once. They wait to be turned on, also on a
       card somebody arranged before they existed. */
    case "stamp":
      return { place: "off", mode: "text" };
    default:
      return { place: "footerL", mode: firstMode(kind) };
  }
}

/* ------------------------------------------------------------------ */
/* The order                                                           */
/* ------------------------------------------------------------------ */

/**
 * The one order of the rows, and a card view holds none of its own. The
 * properties follow their order in Settings → Properties, and the parts a task
 * has of its own sit among them where `ranks` puts them: `rowOrder()` in
 * `row-order.ts` says how, and a part nobody moved stands where it always
 * did. The card view once kept a second order beside that one, so a property
 * dragged up in Settings moved in the panel and stayed where it was on the
 * card. `properties` must be in their order, which is how the board carries
 * them. The title and the description have places of their own, so they ride
 * along behind the key while it leads and at the front once it does not.
 */
export function cardOrder(
  properties: readonly { id: string; position?: string }[],
  ranks: RowRanks = {},
): string[] {
  const rows = rowOrder(
    properties.map((p) => ({ id: p.id, position: p.position ?? "" })),
    ranks,
  );
  const at = rows[0] === "_key" ? 1 : 0;
  return [...rows.slice(0, at), "_title", "_desc", ...rows.slice(at)];
}

/* ------------------------------------------------------------------ */
/* The default                                                         */
/* ------------------------------------------------------------------ */

/**
 * The property the columns of the main board are, which the default card
 * leaves off. Only a board or a roadmap answers, because only those read it: a
 * list keeps a `groupById` it never reads, so a main view that is a list hands
 * the question to the first board. The
 * server and the browser both ask here, so a reset puts back the card the
 * server would draw. `views` must be in their order.
 */
export function mainBoardGroupById(
  views: readonly { kind: string; isDefault: boolean; groupById: string | null }[],
): string | null {
  const boards = views.filter((v) => (GROUPED_KINDS as readonly string[]).includes(v.kind));
  return (boards.find((v) => v.isDefault) ?? boards[0])?.groupById ?? null;
}

/**
 * The card a project has before anybody arranges one: the card this board drew
 * for its first six versions. The lead colour and the key open the header, the
 * people and the labels close it, and everything else lines up in the footer.
 * The colour comes first because a square of colour opens its place in
 * `buildCard`, not because the card view holds an order. The people follow
 * the order of the properties, as every chip but a square does.
 *
 * It does not go through `fallbackRow`, and it should not. That answers "a
 * property arrived, where does it go"; this answers "nobody has ever said", and
 * the honest answer to that is the card people already know.
 */
export function defaultCardView(properties: PropertyDTO[], groupById: string | null): CardView {
  const rows: Record<string, CardRow> = {
    _key: { place: "headerL", mode: "text" },
    _title: { place: "title", mode: "fixed" },
    _desc: { place: "off", mode: "two" },
    _parent: fallbackRow("parent"),
    _checklist: { place: "footerL", mode: "bar" },
    _parts: { place: "footerL", mode: "bar" },
    _comments: { place: "footerL", mode: "text" },
    _created: fallbackRow("stamp"),
    _updated: fallbackRow("stamp"),
  };

  /* The small square of colour a card has always opened with: the first
     select, in the order of the properties, that is not the columns of the
     default view. */
  const lead = properties.find(
    (p) => isSelect(p.type) && p.id !== groupById && p.config.showOnCard !== false,
  );

  for (const property of properties) {
    const kind = KIND_OF_TYPE[property.type];
    if (property.id === lead?.id) {
      rows[property.id] = { place: "headerL", mode: "colour" };
      continue;
    }
    /* The columns already say it, so the card never did. */
    if (property.id === groupById || property.config.showOnCard === false) {
      rows[property.id] = { place: "off", mode: firstMode(kind) };
    } else if (property.type === "multi_select") {
      /* Labels read as words. A row of bare dots asks a newcomer to learn
         every colour before the card tells them anything. */
      rows[property.id] = { place: "headerR", mode: "both" };
    } else {
      rows[property.id] = fallbackRow(kind);
    }
  }

  return { rows };
}

/* ------------------------------------------------------------------ */
/* Reading one back                                                    */
/* ------------------------------------------------------------------ */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * A saved card view, made safe to draw.
 *
 * Nothing rewrites the card view when a property is deleted, exactly as
 * nothing rewrites a filter: a cleanup pass would have to run in four places
 * and would still lose a race. So a saved row can name a property that is gone,
 * and this throws those away every time the card view is read — on the server
 * in `loadBoard`, and again on the write. A row nobody can see must never keep
 * a place on the card.
 *
 * It also settles what a hand-written PATCH cannot be trusted to: the title
 * never moves, only one row holds the edge, and a mode a kind does not offer
 * becomes the one it does. An `order` saved by an older release is not read,
 * and it is not written back: the order is the properties' own.
 *
 * A view may keep a copy of its own. It is passed first and the project's card
 * view second, so one reader answers both: a view with no copy draws the
 * project's, and moves when the project's moves. Such a view is `follower`,
 * and the project's card is read through it: see `followed`.
 */
export function readCardView(
  saved: unknown,
  properties: PropertyDTO[],
  groupById: string | null,
  project?: unknown,
  follower?: Follower,
): CardView {
  if (!hasRows(saved)) {
    if (project === undefined) return defaultCardView(properties, groupById);
    const read = readCardView(project, properties, groupById);
    return follower ? followed(read, properties, groupById, follower) : read;
  }

  const kinds = new Map<string, CardKind>();
  for (const id of CARD_BUILTINS) kinds.set(id, KIND_OF_BUILTIN[id]);
  for (const property of properties) kinds.set(property.id, KIND_OF_TYPE[property.type]);

  const savedRows = saved.rows as Record<string, unknown>;
  const rows: Record<string, CardRow> = {};
  let edgeTaken = false;

  for (const id of cardOrder(properties)) {
    const kind = kinds.get(id)!;
    const fallback = fallbackRow(kind);

    if (kind === "title") {
      rows[id] = { place: "title", mode: "fixed" };
      continue;
    }

    const row = savedRows[id];
    let place: CardPlace = fallback.place;
    let mode: CardMode = fallback.mode;

    if (isRecord(row)) {
      const wanted = row.place;
      if (
        typeof wanted === "string" &&
        (CARD_PLACES as readonly string[]).includes(wanted) &&
        wanted !== "title" &&
        (wanted !== "edge" || (canEdge(kind) && !edgeTaken))
      ) {
        place = wanted as CardPlace;
      }
      if (typeof row.mode === "string" && isMode(kind, row.mode)) mode = row.mode;
    }

    if (place === "edge") {
      edgeTaken = true;
      mode = edgeMode(kind);
    }
    if (!isMode(kind, mode)) mode = firstMode(kind);
    rows[id] = { place, mode };
  }

  return { rows };
}

/** A view that has no copy of its own: what it is, and what its columns are. */
export type Follower = { kind: string; groupById: string | null };

/**
 * The project's card is arranged for the main board, which leaves its own
 * columns off. A view that follows it reads it once more for what it is. A
 * board leaves its own columns off as well, so the cards under 0.2 do not all
 * say 0.2. A list has no columns, so the property the main board groups by
 * comes back on, at the home of its kind: a list with no Status is the
 * hardest read there is.
 *
 * Nothing is written. A view's first change writes a copy of what it drew,
 * so the copy starts from this answer and keeps it.
 */
function followed(
  view: CardView,
  properties: PropertyDTO[],
  mainGroupById: string | null,
  follower: Follower,
): CardView {
  if (follower.kind === "board") {
    const id = follower.groupById;
    const row = id ? view.rows[id] : undefined;
    if (!id || !row || row.place === "off") return view;
    return { rows: { ...view.rows, [id]: { place: "off", mode: row.mode } } };
  }
  /* A timeline has no columns either, and its rows name the value the
     stripe shows, so it reads the card as a list does. */
  if (follower.kind === "list" || follower.kind === "timeline") {
    const property = properties.find((p) => p.id === mainGroupById);
    const row = property ? view.rows[property.id] : undefined;
    if (!property || !row || row.place !== "off") return view;
    const home = fallbackRow(KIND_OF_TYPE[property.type]).place;
    const place = home === "off" ? "footerL" : home;
    return { rows: { ...view.rows, [property.id]: { place, mode: row.mode } } };
  }
  return view;
}

function hasRows(saved: unknown): saved is { rows: Record<string, unknown> } {
  return isRecord(saved) && isRecord(saved.rows);
}

/**
 * A view's own copy, read as any card view is, or null when it has none. Null
 * is the answer that matters: it is what tells a view to draw the project's.
 * The grouping property is not asked, because a copy that exists says where
 * every row sits and never falls back to the default.
 */
export function ownCardView(saved: unknown, properties: PropertyDTO[]): CardView | null {
  return hasRows(saved) ? readCardView(saved, properties, null) : null;
}

/**
 * The card view after one click, ready to save. The panel writes through this
 * so that the rules of `readCardView` hold before the board redraws, not after
 * the server answers.
 */
export function setCardPlace(view: CardView, id: string, place: CardPlace): CardView {
  const rows = { ...view.rows };
  const mine = rows[id];
  if (!mine) return view;

  if (place === "edge") {
    /* The stripe is one property wide. Taking it takes the other one off. */
    for (const [other, row] of Object.entries(rows)) {
      if (other !== id && row.place === "edge") rows[other] = { ...row, place: "off" };
    }
  }
  rows[id] = { ...mine, place };
  return { ...view, rows };
}

/** Where a row goes when it leaves the edge and nobody said where. */
export const OFF_EDGE: CardPlace = "headerL";

/** The places a chip can be put in by name. The edge is a switch of its own. */
export const CHIP_PLACES = ["headerL", "headerR", "body", "footerL", "footerR"] as const;

export function setCardMode(view: CardView, id: string, mode: CardMode): CardView {
  const rows = { ...view.rows };
  const mine = rows[id];
  if (!mine) return view;
  /* The edge is a stripe of colour. Asking for words moves the row off it. */
  const place =
    mine.place === "edge" && mode !== "colour" && mode !== "avatar" ? OFF_EDGE : mine.place;
  rows[id] = { place, mode };
  return { ...view, rows };
}

/* ------------------------------------------------------------------ */
/* Rows, joined to the properties behind them                          */
/* ------------------------------------------------------------------ */

export type CardItem = {
  id: string;
  name: string;
  kind: CardKind;
  place: CardPlace;
  mode: CardMode;
  /** The property behind the row, or null for a part the task has of its own. */
  property: PropertyDTO | null;
  /** The colour that stands for the row in the settings list. */
  color: string;
  builtin: boolean;
  /** The title cannot move and cannot come off. */
  fixed: boolean;
  /** A built-in somebody moved in the order, so it holds a rank of its own. */
  moved?: boolean;
};

const BUILTIN_COLOR = "#8b8f98";

/** Every row of the card view, in `cardOrder`, with the property behind it. */
export function cardItems(
  view: CardView,
  properties: PropertyDTO[],
  ranks: RowRanks = {},
): CardItem[] {
  const byId = new Map(properties.map((p) => [p.id, p]));
  const items: CardItem[] = [];

  for (const id of cardOrder(properties, ranks)) {
    const row = view.rows[id];
    if (!row) continue;
    const property = byId.get(id) ?? null;

    if (property) {
      items.push({
        id,
        name: property.name,
        kind: KIND_OF_TYPE[property.type],
        place: row.place,
        mode: row.mode,
        property,
        color: property.options[0]?.color ?? BUILTIN_COLOR,
        builtin: false,
        fixed: false,
      });
      continue;
    }

    if (!(CARD_BUILTINS as readonly string[]).includes(id)) continue;
    const builtin = id as CardBuiltin;
    items.push({
      id,
      name: CARD_BUILTIN_NAME[builtin],
      kind: KIND_OF_BUILTIN[builtin],
      place: row.place,
      mode: row.mode,
      property: null,
      color: builtin === "_title" ? "#cdd2d9" : BUILTIN_COLOR,
      builtin: true,
      fixed: builtin === "_title",
      ...(ranks[builtin as keyof RowRanks] !== undefined ? { moved: true } : {}),
    });
  }

  return items;
}

/**
 * The rows again as the object that is stored. A click says what the whole card
 * view becomes, so the panel turns what it is showing back into one of these
 * and writes the change onto it.
 */
export function viewOf(items: CardItem[]): CardView {
  return {
    rows: Object.fromEntries(items.map((i) => [i.id, { place: i.place, mode: i.mode }])),
  };
}

/* ------------------------------------------------------------------ */
/* Drawing a card                                                      */
/* ------------------------------------------------------------------ */

/**
 * One small part of a card. Every place holds a list of these, and the card
 * draws them the same way wherever they landed.
 */
export type CardChip = {
  key: string;
  /** The card view row it was drawn for. Drawn on the chip and read by
      nothing that decides: Settings uses it to point at the chip a row is. */
  item: string;
  /** The tooltip: the row this came from, and what the task holds for it. */
  tip: string;
  swatch: { color: string; round: boolean } | null;
  /** The icon the option carries. It takes the swatch's place in the
      swatch's colour, or sits in the ink of the fill. */
  icon: OptionIcon | null;
  /** The colour painted behind the words, instead of beside them. */
  fill: string | null;
  person: Person | null;
  text: string | null;
  /** A hairline box around it. */
  boxed: boolean;
  /** Monospace, like the key and the dates. Off for words a person wrote or
   *  named: a description, an option, a person. */
  mono: boolean;
  /** The checklist bar. */
  bar: { done: number; total: number } | null;
  /** The speech bubble that goes in front of a comment count. */
  bubble: boolean;
  /** The task this one is a part of: a glyph, its key and its title, which
      opens it when pressed. */
  parent: TaskName | null;
};

export type CardSlots = {
  /** The colour of the stripe down the left, or null. */
  edge: string | null;
  headerL: CardChip[];
  headerR: CardChip[];
  /** The description, when it sits in the body. */
  body: { text: string; lines: number } | null;
  bodyChips: CardChip[];
  footerL: CardChip[];
  footerR: CardChip[];
};

function chip(item: CardItem, key: string, value: string, extra: Partial<CardChip>): CardChip {
  return {
    key,
    item: item.id,
    tip: `${item.name} · ${value}`,
    swatch: null,
    icon: null,
    fill: null,
    person: null,
    text: null,
    boxed: false,
    mono: true,
    bar: null,
    bubble: false,
    parent: null,
    ...extra,
  };
}

/** The colour a chip carries, whichever way it wears it. */
function chipColour(chip: CardChip | undefined): string | null {
  return chip?.swatch?.color ?? chip?.fill ?? chip?.person?.color ?? null;
}

/**
 * The key of every task a Tasks value can name, live and archived, by id. A
 * deleted task is not on the board, so it is not here and its id draws
 * nothing. It is handed in as the members are: a card has no list of tasks.
 */
export type TaskKeys = ReadonlyMap<string, string>;

const NO_KEYS: TaskKeys = new Map();

/**
 * A task as another card names it: the parent a part's card says it belongs
 * to. It comes down as a prop, apart from the task, so renaming the parent
 * draws its parts again and nothing else.
 */
export type TaskName = { id: string; key: string; title: string };

/** The lookup a card is handed, from the tasks the board carries. */
export function taskKeys(
  live: readonly Pick<TaskDTO, "id" | "key">[],
  archived: readonly { id: string; key: string }[] = [],
): TaskKeys {
  const keys = new Map<string, string>();
  for (const task of archived) keys.set(task.id, task.key);
  for (const task of live) keys.set(task.id, task.key);
  return keys;
}

/**
 * The key a Tasks value names. The parent the card is handed counts too: it
 * is on the board, so its key is already in `keys`, except on the stand-in
 * card of the preview, whose parent is on no board.
 */
function keyOf(id: string, keys: TaskKeys, parent: TaskName | null): string | undefined {
  return keys.get(id) ?? (parent?.id === id ? parent.key : undefined);
}

/**
 * Whether the board may keep handing the cards the last lookup. Only a Tasks
 * value reads it, so a task made or deleted changes nothing a card draws
 * unless a Tasks value names it; every card would draw again for a new Map.
 * A key that changed, as under a renamed project key, always lets it go.
 */
export function keepKeys(
  last: TaskKeys,
  next: TaskKeys,
  live: readonly Pick<TaskDTO, "values">[],
  properties: readonly Pick<PropertyDTO, "id" | "type">[],
): boolean {
  for (const [id, key] of next) {
    const was = last.get(id);
    if (was !== undefined && was !== key) return false;
  }
  const linked = properties.filter((p) => KIND_OF_TYPE[p.type] === "tasks").map((p) => p.id);
  if (!linked.length) return true;
  /* An id in only one lookup is a task made or deleted since. */
  const apart = (id: string) => last.has(id) !== next.has(id);
  for (const task of live)
    for (const propertyId of linked) {
      const value = task.values[propertyId];
      if (Array.isArray(value) && value.some((id) => typeof id === "string" && apart(id)))
        return false;
    }
  return true;
}

/**
 * The progress a parent carries after its title in a list of parts under
 * their parents: the Children chip as a bar, whatever the card view says of
 * the Children column, because a chevron with no count says nothing about
 * what it folds. Null when the task has no parts.
 */
export function partsChip(task: TaskDTO): CardChip | null {
  const item = {
    id: "_parts",
    name: CARD_BUILTIN_NAME._parts,
    kind: "parts",
    mode: "bar",
  } as CardItem;
  return chipsFor(item, task, [], [], [], "UTC")[0] ?? null;
}

/**
 * What a task holds for one row, as the parts the card draws. Empty is empty.
 * `whole` is a list cell, which has the room to say every key.
 */
function chipsFor(
  item: CardItem,
  task: TaskDTO,
  members: MemberDTO[],
  former: FormerDTO[],
  properties: PropertyDTO[],
  timeZone: string,
  keys: TaskKeys = NO_KEYS,
  whole = false,
  parent: TaskName | null = null,
): CardChip[] {
  const boxed = item.mode === "boxed";

  switch (item.kind) {
    case "id":
      return [chip(item, `${item.id}-${task.id}`, task.key, { text: task.key, boxed })];

    case "desc": {
      const text = task.description.trim();
      if (!text) return [];
      return [chip(item, `${item.id}-${task.id}`, text, { text, mono: false })];
    }

    case "checklist": {
      if (task.checklistTotal === 0) return [];
      const count = `${task.checklistDone}/${task.checklistTotal}`;
      return [
        chip(item, `${item.id}-${task.id}`, count, {
          text: count,
          bar:
            item.mode === "bar" ? { done: task.checklistDone, total: task.checklistTotal } : null,
        }),
      ];
    }

    /* The count arrives ready from the server: the card asks no part
       whether it is done. */
    case "parts": {
      if (!task.parts) return [];
      const count = `${task.parts.done}/${task.parts.total}`;
      return [
        chip(item, `${item.id}-${task.id}`, count, {
          text: count,
          bar: item.mode === "bar" ? task.parts : null,
        }),
      ];
    }

    /* The name comes from the board's tasks and not from this one, so a
       parent that was deleted, and is on no board, draws nothing. */
    case "parent": {
      if (!parent || parent.id !== task.parentId) return [];
      return [
        chip(item, `${item.id}-${task.id}`, `${parent.key} ${parent.title}`, {
          text: parent.title,
          mono: false,
          boxed,
          parent,
        }),
      ];
    }

    case "comments": {
      if (task.commentCount === 0) return [];
      const count = String(task.commentCount);
      return [chip(item, `${item.id}-${task.id}`, count, { text: count, bubble: true })];
    }

    /* A moment, read as the day it was in the project's zone. The zone is
       named, so the server and the browser draw the same day. */
    case "stamp": {
      const text = formatDate(todayIn(timeZone, new Date(stampOf(item.id, task))));
      return [chip(item, `${item.id}-${task.id}`, text, { text, boxed })];
    }

    default:
      break;
  }

  const property = item.property;
  if (!property) return [];
  /* A property a task does not carry, by its own rule, draws nothing, so the
     card, the list cell and the stripe agree with the panel. */
  if (!isShown(property, task.values, properties)) return [];
  const value = task.values[property.id];
  if (value === null || value === undefined || value === "") return [];

  switch (item.kind) {
    case "select": {
      const ids = Array.isArray(value) ? value.map(String) : [String(value)];
      const chips: CardChip[] = [];
      for (const id of ids) {
        const option = property.options.find((o) => o.id === id);
        if (!option) continue;
        const filled = item.mode === "fill";
        chips.push(
          chip(item, `${item.id}-${task.id}-${option.id}`, option.name, {
            swatch:
              item.mode === "text" || filled
                ? null
                : { color: option.color, round: item.mode === "both" },
            /* Words alone stay words alone; every other mode wears the icon. */
            icon: item.mode === "text" ? null : readOptionIcon(option.icon),
            fill: filled ? option.color : null,
            text: item.mode === "colour" ? null : option.name,
            /* The fill is the box. A second ground under it says nothing. */
            boxed: item.mode !== "colour" && !filled,
            /* An option is a word somebody named, so it reads in the sans;
               the mono is for codes: keys, counts, days. */
            mono: false,
          }),
        );
      }
      return chips;
    }

    case "person": {
      const person = personOf(value, members, former);
      if (!person) return [];
      const name = personName(person);
      return [
        chip(item, `${item.id}-${task.id}`, name, {
          person: item.mode === "text" ? null : person,
          text: item.mode === "avatar" ? null : name,
          boxed: item.mode === "both",
          /* A name is a word, not a code. */
          mono: false,
        }),
      ];
    }

    case "date": {
      const text = formatDate(String(value));
      return [chip(item, `${item.id}-${task.id}`, text, { text, boxed })];
    }

    case "flag": {
      if (value !== true) return [];
      /* A box nobody gave an icon still draws one, so Icon never draws
         nothing for a ticked task. */
      if (item.mode === "icon") {
        /* The colour stands where a swatch would, so the icon wears it as an
           option's does. With none it keeps the ink of words. */
        const color = readHex(property.config.color);
        return [
          chip(item, `${item.id}-${task.id}`, "Yes", {
            /* The box has no value worth a word, so the tip is its name. */
            tip: item.name,
            icon: readOptionIcon(property.config.icon) ?? "CheckSquare",
            swatch: color ? { color, round: false } : null,
            text: null,
          }),
        ];
      }
      return [chip(item, `${item.id}-${task.id}`, item.name, { text: item.name, boxed })];
    }

    case "link": {
      /* One chip and a count, never one chip per link: ten pull requests on a
         card would be the whole card. The chip is words and not a link, so a
         click on it still opens the task. */
      const labels = linksOf(value).map(linkLabel);
      if (!labels.length) return [];
      const more = labels.length > 1 ? ` +${labels.length - 1}` : "";
      return [
        chip(item, `${item.id}-${task.id}`, labels.join(", "), {
          text: `${labels[0]}${more}`,
          boxed,
        }),
      ];
    }

    case "tasks": {
      /* As a link: one chip, the first key and a count, and words rather
         than a link, so a click on it opens the card's own task. A list cell
         has the room, so it says every key. */
      const named = (Array.isArray(value) ? value : [])
        .map((id) => (typeof id === "string" ? keyOf(id, keys, parent) : undefined))
        .filter((key): key is string => Boolean(key));
      if (!named.length) return [];
      const all = named.join(", ");
      const more = named.length > 1 ? ` +${named.length - 1}` : "";
      return [
        chip(item, `${item.id}-${task.id}`, all, {
          text: whole ? all : `${named[0]}${more}`,
          boxed,
        }),
      ];
    }

    default: {
      /* A cut says so, and the tooltip keeps the whole value: without the
         mark a long value reads as a short one. */
      const all = String(value);
      const cut = cutText(all, 40);
      const text = cut.length < all.length ? `${cut.trimEnd()}…` : all;
      return [chip(item, `${item.id}-${task.id}`, all, { text, boxed })];
    }
  }
}

/** The moment a stamp row stands for. */
export function stampOf(id: string, task: TaskDTO): string {
  return id === "_created" ? task.createdAt : task.updatedAt;
}

/**
 * The properties behind the items. Every property has an item, the ones off
 * the card too, so this is the whole list a rule's chain is walked through.
 */
function propertiesOf(items: CardItem[]): PropertyDTO[] {
  return items.flatMap((item) => (item.property ? [item.property] : []));
}

/**
 * A chip that opens its place: a square of colour, ahead of the key and of
 * every other chip, so a card that nobody rearranged still leads with its
 * square. Only the square does, and only until somebody moves the key: from
 * then on the order alone decides, so the key can sit before a square or
 * after it. A face and a checkbox's icon carry no words either, but they
 * follow `cardOrder()` like any chip with words. The rule keys off the mode
 * and never off a property, so it names nothing and moves with the mode a
 * person picks.
 */
export function leadsPlace(item: CardItem): boolean {
  return item.mode === "colour";
}

/** Whether the squares still open their places: until the key holds a rank. */
export function squaresLead(items: CardItem[]): boolean {
  return !items.some((item) => item.id === "_key" && item.moved);
}

/**
 * The rows in the order a card draws them: in `cardOrder`, with the squares
 * first while they lead. `lead` is asked of the whole card, because a place
 * alone may not hold the key.
 */
export function drawOrder(items: CardItem[], lead: boolean = squaresLead(items)): CardItem[] {
  if (!lead) return items;
  return [...items.filter(leadsPlace), ...items.filter((item) => !leadsPlace(item))];
}

/** How many lines of the description a mode draws. */
export function descLines(mode: CardMode): number {
  return mode === "one" ? 1 : 2;
}

/**
 * One row drawn alone on a task, as `buildCard` would draw it with every other
 * row off. The card editor draws each chip with this, so a chip there cannot
 * read one way and another on the board. The other rows stay in, off, because
 * a row shown only under a rule needs the properties of the whole card.
 */
export function buildOne(
  items: CardItem[],
  item: CardItem,
  task: TaskDTO,
  members: MemberDTO[],
  former: FormerDTO[] = [],
  timeZone: string = "UTC",
  keys: TaskKeys = NO_KEYS,
  parent: TaskName | null = null,
): CardSlots {
  const alone = items.map((i) => (i.id === item.id ? item : { ...i, place: "off" as const }));
  return buildCard(alone, task, members, former, timeZone, keys, parent);
}

/**
 * A task, laid out the way the card view asks for. A card only draws what a
 * task actually holds, so a task with no due date has a shorter footer than the
 * one beside it and neither leaves a gap.
 */
export function buildCard(
  items: CardItem[],
  task: TaskDTO,
  members: MemberDTO[],
  former: FormerDTO[] = [],
  timeZone: string = "UTC",
  keys: TaskKeys = NO_KEYS,
  parent: TaskName | null = null,
): CardSlots {
  const properties = propertiesOf(items);
  const slots: CardSlots = {
    edge: null,
    headerL: [],
    headerR: [],
    body: null,
    bodyChips: [],
    footerL: [],
    footerR: [],
  };

  for (const item of drawOrder(items)) {
    if (item.place === "off" || item.place === "title") continue;

    if (item.place === "edge") {
      slots.edge = chipColour(chipsFor(item, task, members, former, properties, timeZone)[0]);
      continue;
    }

    if (item.kind === "desc" && item.place === "body") {
      const text = task.description.trim();
      if (text) slots.body = { text, lines: descLines(item.mode) };
      continue;
    }

    const chips = chipsFor(item, task, members, former, properties, timeZone, keys, false, parent);
    if (!chips.length) continue;
    if (item.place === "headerL") slots.headerL.push(...chips);
    else if (item.place === "headerR") slots.headerR.push(...chips);
    else if (item.place === "footerL") slots.footerL.push(...chips);
    else if (item.place === "footerR") slots.footerR.push(...chips);
    else slots.bodyChips.push(...chips);
  }

  return slots;
}

/**
 * A task laid out the way a list needs it.
 *
 * The same chips as a card, from the same `chipsFor`, but kept under the row
 * they came from: a card merges every row of a place into one strip, and a
 * table has a cell for each. The edge is the same answer the card gets, so a
 * row and the card of the same task wear one colour.
 */
export type RowSlots = {
  edge: string | null;
  /** The description, when the card view puts it anywhere a card would draw it. */
  desc: string | null;
  cells: Record<string, CardChip[]>;
};

export function buildRow(
  items: CardItem[],
  task: TaskDTO,
  members: MemberDTO[],
  former: FormerDTO[] = [],
  timeZone: string = "UTC",
  keys: TaskKeys = NO_KEYS,
  parent: TaskName | null = null,
): RowSlots {
  const properties = propertiesOf(items);
  const slots: RowSlots = { edge: null, desc: null, cells: {} };

  for (const item of items) {
    if (item.place === "off" || item.place === "title") continue;

    if (item.place === "edge") {
      slots.edge = chipColour(chipsFor(item, task, members, former, properties, timeZone)[0]);
      continue;
    }

    /* A line has one line, so the description never becomes a column of its
       own: it follows the title, and only when the card would draw it too. */
    if (item.kind === "desc") {
      slots.desc = task.description.trim() || null;
      continue;
    }

    /*
     * A colour with no word beside it is a legend nobody was given. On a card
     * that is a fair trade — the chip sits among eight others and room is the
     * scarce thing, and the title above it carries the meaning. A column has
     * the room, and its heading names the property, never the value: a row of
     * bare squares under PRIORITY says only that the task has one.
     *
     * A face is the same legend. Two initials under ASSIGNEE name nobody to a
     * newcomer, and the person column is the one people scan most. So a face
     * reads as the card's own Both, which keeps it one answer from `chipsFor`
     * and keeps the `gone` look of somebody who left.
     */
    const named: CardItem =
      item.mode === "colour" || item.mode === "avatar" ? { ...item, mode: "both" } : item;
    slots.cells[item.id] = chipsFor(
      named,
      task,
      members,
      former,
      properties,
      timeZone,
      keys,
      true,
      parent,
    );
  }

  return slots;
}

/**
 * How much of a line of the search palette's pane a value takes, by its type.
 * A value that is one word or one face takes half, so two sit side by side; a
 * value that can be many, or long, takes the line. A `Record` over every type,
 * so a new type cannot be added without saying which.
 */
export const PANE_ROOM: Record<PropertyType, "half" | "whole"> = {
  select: "half",
  iteration: "half",
  person: "half",
  date: "half",
  checkbox: "half",
  number: "half",
  multi_select: "whole",
  text: "whole",
  link: "whole",
  relation: "whole",
};

/** How many lines of values the pane draws before it says how many more. */
export const PANE_LINES = 6;

/** One value of the pane: the property's own name and the chips of its value. */
export type PaneValue = {
  id: string;
  name: string;
  room: "half" | "whole";
  chips: CardChip[];
};

export type PaneValues = {
  /** One or two halves, or one whole, a line. */
  lines: PaneValue[][];
  /** How many valued properties did not fit. */
  more: number;
};

/**
 * What the search palette's pane says of a task's values.
 *
 * Every property that holds a value, whether the card view has it off or on,
 * in `cardItems`' order, which is the one order of Settings. A value reads as
 * a list cell reads it, by `buildRow`'s rule: a colour or a face alone gets
 * its name back. Two differences, both because the label beside it already
 * names the property: a ticked box draws its icon and not its name again,
 * and a link or a Tasks value is one chip each, so a whole line can be cut
 * after any of them and say how many it left out.
 */
export function buildPane(
  items: CardItem[],
  task: TaskDTO,
  members: MemberDTO[],
  former: FormerDTO[] = [],
  timeZone: string = "UTC",
  keys: TaskKeys = NO_KEYS,
): PaneValues {
  const properties = propertiesOf(items);
  const valued: PaneValue[] = [];

  for (const item of items) {
    const property = item.property;
    if (!property) continue;
    const named: CardItem =
      item.kind === "flag"
        ? { ...item, mode: "icon" }
        : item.mode === "colour" || item.mode === "avatar"
          ? { ...item, mode: "both" }
          : item;
    const value = task.values[property.id];
    const draw = (values: TaskDTO["values"]) =>
      chipsFor(named, { ...task, values }, members, former, properties, timeZone, keys, true);
    const chips =
      (item.kind === "link" || item.kind === "tasks") && Array.isArray(value)
        ? value.flatMap((one, i) =>
            /* One chip an item, so each needs a key of its own. */
            draw({ ...task.values, [property.id]: [one] }).map((c) => ({
              ...c,
              key: `${c.key}-${i}`,
            })),
          )
        : draw(task.values);
    if (!chips.length) continue;
    valued.push({ id: item.id, name: property.name, room: PANE_ROOM[property.type], chips });
  }

  /* Halves pair up in order; a whole, or a half before a whole, takes its own line. */
  const lines: PaneValue[][] = [];
  let used = 0;
  for (const value of valued) {
    const last = lines[lines.length - 1];
    if (value.room === "half" && last?.length === 1 && last[0].room === "half") {
      last.push(value);
      used += 1;
      continue;
    }
    if (lines.length === PANE_LINES) break;
    lines.push([value]);
    used += 1;
  }
  return { lines, more: valued.length - used };
}

/**
 * The colour the panel takes: the stripe the card draws down its left side, so
 * a card and the panel it opens are the same colour. It is the card view that
 * decides, and this asks it the same way the card does rather than working a
 * colour out a second time — a panel that names its own property drifts from
 * the board the first time somebody moves the edge.
 *
 * A board with no stripe falls back to the first colour the card leads with. A
 * row that reads as words carries none, and neither does an empty value, which
 * is why the answer is a colour and not a property.
 */
export function cardAccent(
  items: CardItem[],
  task: TaskDTO,
  members: MemberDTO[],
  former: FormerDTO[] = [],
): string | null {
  return cardStripe(items, task, members, former)?.color ?? null;
}

/**
 * The stripe of `cardAccent` with the name of the value that wears it: "Done"
 * for a status, "Ada" for a person. A timeline row says it under the title,
 * so the colour of its bar is never a colour nobody can name.
 */
export function cardStripe(
  items: CardItem[],
  task: TaskDTO,
  members: MemberDTO[],
  former: FormerDTO[] = [],
): { color: string; word: string } | null {
  const properties = propertiesOf(items);
  /* A day carries no colour, so the zone it is read in cannot change the answer. */
  const stripeOf = (
    item: CardItem,
    chip = chipsFor(item, task, members, former, properties, "UTC")[0],
  ): { color: string; word: string } | null => {
    const color = chipColour(chip);
    if (!chip || !color) return null;
    /* The tip is "Status · Done": the row's name, then what the task holds. */
    const lead = `${item.name} · `;
    return { color, word: chip.tip.startsWith(lead) ? chip.tip.slice(lead.length) : chip.tip };
  };

  const edge = items.find((i) => i.place === "edge");
  if (edge) return stripeOf(edge);

  /* The first colour the card draws, read as it is read: the head, the body,
     then the foot, and in each place in `drawOrder`, so a square that leads
     its place on the card leads here too. The card is built for it rather
     than walked again, so the two cannot put the chips in two orders. */
  const card = buildCard(items, task, members, former);
  const byId = new Map(items.map((i) => [i.id, i]));
  for (const chip of [
    ...card.headerL,
    ...card.headerR,
    ...card.bodyChips,
    ...card.footerL,
    ...card.footerR,
  ]) {
    const item = byId.get(chip.item);
    const stripe = item ? stripeOf(item, chip) : null;
    if (stripe) return stripe;
  }
  return null;
}

/** The first person property the card shows, whose face a timeline puts after a bar. */
export function cardFace(items: CardItem[]): CardItem | null {
  return items.find((i) => i.kind === "person" && i.place !== "off" && i.property) ?? null;
}

/* ------------------------------------------------------------------ */
/* A card to look at while arranging one                               */
/* ------------------------------------------------------------------ */

/*
 * The stand-in card is drawn on the server and again in the browser, so nothing
 * in it may come from the clock: the two would disagree across a midnight or a
 * timezone, and React would throw the server tree away. A written-out date it
 * is, then.
 */
const SAMPLE_DATE = "2026-08-29";
const SAMPLE_TIME = "2026-08-27T09:00:00.000Z";

/**
 * A stand-in task for the settings preview, used only while a project has no
 * tasks of its own. It fills in one value for every property, so every row a
 * person clicks has something to show.
 */
export function sampleTask(properties: PropertyDTO[], members: MemberDTO[], key: string): TaskDTO {
  const values: TaskDTO["values"] = {};
  for (const property of properties) {
    switch (property.type) {
      case "iteration":
      case "select":
        if (property.options[0]) values[property.id] = property.options[0].id;
        break;
      case "multi_select":
        values[property.id] = property.options.slice(0, 2).map((o) => o.id);
        break;
      case "person":
        if (members[0]) values[property.id] = members[0].id;
        break;
      case "date":
        values[property.id] = SAMPLE_DATE;
        break;
      case "number":
        values[property.id] = 3;
        break;
      case "checkbox":
        values[property.id] = true;
        break;
      case "link":
        values[property.id] = ["https://github.com/acme/shop/pull/12"];
        break;
      case "relation":
        /* The one other task the preview has a key for. */
        values[property.id] = [SAMPLE_PARENT_ID];
        break;
      default:
        values[property.id] = "Some text";
    }
  }

  return {
    id: "sample",
    number: 1,
    key: `${key}-1`,
    title: "A card of this project, drawn the way the rows say",
    description: "The description sits in the body. Two lines of it, or one, or none at all.",
    position: "V",
    createdAt: SAMPLE_TIME,
    updatedAt: SAMPLE_TIME,
    archivedAt: null,
    values,
    checklistTotal: 4,
    checklistDone: 3,
    commentCount: 2,
    blockedBy: [],
    parts: { done: 3, total: 5 },
    parentId: SAMPLE_PARENT_ID,
  };
}

const SAMPLE_PARENT_ID = "sample-parent";

/** The parent the stand-in task is a part of, so its Parent row has words. */
export function sampleParent(key: string): TaskName {
  return { id: SAMPLE_PARENT_ID, key: `${key}-2`, title: "The bigger piece this is a part of" };
}

/** How many cards the preview draws. Settings reads this many and a parent. */
export const PREVIEW_COUNT = 3;

/**
 * The tasks the preview draws: the ones that carry the most, because a card
 * that holds nothing shows nothing and teaches nothing.
 */
export function previewTasks(
  tasks: TaskDTO[],
  properties: PropertyDTO[],
  members: MemberDTO[],
  key: string,
  count = PREVIEW_COUNT,
): TaskDTO[] {
  if (!tasks.length) return [sampleTask(properties, members, key)];
  /* The count of its parts shows only on a parent, so when the project has
     one, the best parent is taken first and the rest fill by weight. */
  const weight = (task: TaskDTO) =>
    Object.values(task.values).filter((v) =>
      Array.isArray(v) ? v.length > 0 : v !== null && v !== undefined && v !== "",
    ).length;
  const sorted = [...tasks].sort((a, b) => weight(b) - weight(a));
  const parent = sorted.find((t) => t.parts);
  if (!parent) return sorted.slice(0, count);
  return [parent, ...sorted.filter((t) => t !== parent)].slice(0, count);
}
