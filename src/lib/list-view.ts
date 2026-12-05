import { type CardItem, fallbackRow, MODES_FOR_KIND, setCardPlace } from "./card-view";
import {
  CARD_BUILTINS,
  type CardBuiltin,
  type CardKind,
  type CardMode,
  type CardView,
  type ColumnWidths,
  type PropertyDTO,
  type PropertyType,
  type SortDirection,
} from "./types";

/**
 * What a list carries, and how wide.
 *
 * A list row is the card view read across instead of down: the same rows, in
 * the same order, drawn by the same chips. So nothing here names a property
 * either, and there is no second place to arrange one — the card view page
 * arranges both. Adding a property type means one line in `WIDTH_OF_TYPE`.
 */

/** One column of a list: a row of the card view, given a width. */
export type ListColumn = {
  id: string;
  name: string;
  item: CardItem;
  /**
   * The most room the column takes, in pixels. A column is as wide as its
   * widest value or its heading, whichever is wider, up to this. The title
   * alone is flexible and carries 0.
   */
  width: number;
  /**
   * The track the person's width gives this column, or null for one that
   * sizes itself. A sized column is that wide whatever it holds: somebody who
   * narrowed Labels asked for the words to be cut.
   */
  track: string | null;
  /** A number reads from the right, so its column does too. */
  right: boolean;
  /**
   * How far from the left this column stays put while the list scrolls
   * sideways, or null for a column that scrolls away. Only the key and the
   * title are held: with the panel open a wide list scrolls, and a row whose
   * name has gone is a row you cannot identify.
   */
  pin: number | null;
};

/** How wide the title may be squeezed before the whole list scrolls sideways. */
export const TITLE_MIN_WIDTH = 200;

/**
 * How wide the title is allowed to grow. Without a ceiling one long title
 * would push every property off the window, which is the one thing a person
 * came to a list to compare.
 */
export const TITLE_MAX_WIDTH = 520;

/**
 * How much of a narrow window the title may hold before it gives way. The key
 * and the title are both held in place, and on a phone a 200 px title left
 * room for one property at a time. A variable, so a touch screen can give the
 * title more of a phone without a second template.
 */
export const TITLE_MIN_SHARE = "var(--list-title-share, 40vw)";

/**
 * The narrowest a column may be. A cell can afford to be small — a comment
 * count is one digit — but the heading above it still has to name the
 * property, and a column headed ASSIGN teaches nobody anything.
 */
const HEADING_WIDTH = 80;

/** The gap between two columns. It has to be known to pin one. */
const LIST_GAP = 8;

/**
 * The most room a value may take. A column shrinks to what it holds, so this
 * is a ceiling and not a size: Estimate holding "S" is as wide as its heading.
 * It keys off the property type and not off the card kind, because it is about
 * the shape of the content rather than how it reads: a number is short where
 * the text beside it is long, and the two share a kind.
 */
const WIDTH_OF_TYPE: Record<PropertyType, number> = {
  select: 112,
  multi_select: 156,
  person: 140,
  date: 84,
  checkbox: 96,
  text: 168,
  number: 76,
  link: 168,
  relation: 156,
  iteration: 112,
};

const WIDTH_OF_BUILTIN: Record<CardBuiltin, number> = {
  /* The gutter comes out of the first column, and the key is nearly always
     it. So the key carries the room the gutter takes, and its heading still
     has the same space to name itself in. It is the one column with a fixed
     width, because the title is held in place just after it and has to know
     where that is. */
  _key: 100,
  _title: 0,
  _desc: 0,
  _parent: 200,
  _checklist: 88,
  _parts: HEADING_WIDTH,
  _comments: HEADING_WIDTH,
  _created: 84,
  _updated: 84,
};

/**
 * How narrow a person may drag a column. Narrow enough to squeeze a count down
 * to its digits, and wide enough that a heading can still be found to drag
 * back out. The title keeps a wider floor, because it is the one column that
 * names the row.
 */
export const COLUMN_MIN_WIDTH = 72;
export const TITLE_DRAG_MIN_WIDTH = 160;

export function columnMin(columnId: string): number {
  return columnId === "_title" ? TITLE_DRAG_MIN_WIDTH : COLUMN_MIN_WIDTH;
}

/**
 * The floor a column is drawn with: a kept width on a window narrower than the
 * one it was made on, and a column nobody sized, however short what it holds.
 * Lower than a drag's floor on purpose: a column that already sat under that
 * when somebody dragged — Due, holding one short date — is kept at what it
 * was, and a higher floor here pushed the row past the window on the very next
 * paint. Every column is drawn at least this wide, so a width in hand is never
 * under what the drop draws, and letting go moves nothing.
 */
const TRACK_FLOOR = 40;
const TITLE_TRACK_FLOOR = 120;

export function trackFloor(columnId: string): number {
  return columnId === "_title" ? TITLE_TRACK_FLOOR : TRACK_FLOOR;
}

/**
 * How far a drag may squeeze a column that is `width` wide now: down to the
 * drag's floor, or not at all if it is already under that, and never under
 * the floor it is drawn with.
 */
export function dragMin(columnId: string, width: number): number {
  return Math.max(trackFloor(columnId), Math.min(columnMin(columnId), width));
}

/**
 * Whether a person may drag this column wider or narrower. Not the key: it
 * carries the gutter with the check, and the title is held in place just
 * after it, so its width is part of the layout and not a preference.
 */
export function canResize(item: CardItem): boolean {
  return item.id !== "_key" && item.id !== "_desc";
}

/**
 * A width as it is kept: the column's share of the list, so a width made on a
 * wide window still fits a narrow one, or the list beside an open task. Four
 * places are a tenth of a pixel on a wide screen.
 */
export function shareOf(width: number, of: number): number {
  return Math.round(Math.min(Math.max(width / of, 0.0001), 1) * 10000) / 10000;
}

/**
 * The widths a lens row holds, read afresh as its order is. It lives in the
 * row's `filters` beside the rules, so a lens is still one row and one write.
 * A width that names a column that is gone is dropped here every time, so a
 * deleted property needs no cleanup. A width is a share of the list, more
 * than nothing and at most all of it; anything else is dropped.
 */
export function readLensWidths(raw: unknown, properties: PropertyDTO[]): ColumnWidths {
  if (!raw || typeof raw !== "object") return {};
  const widths = (raw as { widths?: unknown }).widths;
  if (!widths || typeof widths !== "object" || Array.isArray(widths)) return {};

  const known = new Set<string>([...CARD_BUILTINS, ...properties.map((p) => p.id)]);
  const out: ColumnWidths = {};
  for (const [id, width] of Object.entries(widths as Record<string, unknown>)) {
    if (!known.has(id) || id === "_key" || id === "_desc") continue;
    if (typeof width !== "number" || !Number.isFinite(width)) continue;
    if (width <= 0 || width > 1) continue;
    out[id] = width;
  }
  return out;
}

function widthOf(item: ListColumn["item"]): number {
  if (!item.property) return WIDTH_OF_BUILTIN[item.id as CardBuiltin] ?? 96;
  /* Every mode draws words in a row: `buildRow` names a colour and puts a
     name beside a face, because a column's heading names the property and
     never the value. So the room is the type's, whatever the card wears. */
  return WIDTH_OF_TYPE[item.property.type];
}

/** The columns a tree of parts leaves out, because its rows already tell them. */
export const TREE_TOLD: ReadonlySet<string> = new Set(["_parts", "_parent"]);

/**
 * The columns of a list, settled the way `readCardView` settles a card.
 *
 * A row that is off the card is off the list. The edge is the stripe down the
 * side, not a column. The description joins the title, because a line has one
 * line. The key opens the row and the title follows it, because a table is
 * read from the left and the name of the task is what somebody looks for.
 *
 * The five places of a card collapse here. `headerL`, `body`, `footerR` and
 * the rest all mean "a column", in `cardOrder`: the one order Settings drags,
 * the parts a task has of its own among the properties. A place says where
 * a chip sits on a card, and a row is one line. Only `off` and `edge` still say
 * anything, which is why the card view page needs no new place and no new mode.
 *
 * A tree of parts, `nested`, leaves out `TREE_TOLD`. The sort choices ask with
 * no option, so a tree can still be sorted by them.
 */
export function listColumns(
  items: CardItem[],
  shares: ColumnWidths = {},
  live: Record<string, number> | null = null,
  { nested = false }: { nested?: boolean } = {},
): ListColumn[] {
  const columns: ListColumn[] = [];
  /* Pixels while an edge is held, because the drag works in what is on the
     screen. A share otherwise, never under the column's floor: a narrow
     window shrinks a column only so far, and then the list scrolls. */
  const trackOf = (item: CardItem): string | null => {
    if (!canResize(item)) return null;
    const px = live?.[item.id];
    if (px !== undefined) return `${px}px`;
    const share = shares[item.id];
    if (share === undefined) return null;
    const floor = trackFloor(item.id);
    /* `--list-panel` is the list's window, measured; until it is, on the
       server's paint, the grid's own width is close enough. */
    return `max(${floor}px, calc(var(--list-panel, 100%) * ${share}))`;
  };

  for (const item of items) {
    if (item.place === "off" || item.place === "edge") continue;
    if (item.id === "_desc") continue;
    /* In a tree the parts bar sits by a parent's title and a part sits under
       its parent, so both columns would say what the rows already say. */
    if (nested && TREE_TOLD.has(item.id)) continue;

    columns.push({
      id: item.id,
      name: item.name,
      item,
      width: item.id === "_title" ? 0 : widthOf(item),
      track: trackOf(item),
      right: item.property?.type === "number",
      pin: null,
    });
  }

  /* The key and the title always sit on the list. A row of nothing but chips
     names nothing, and the key is what somebody pastes to name a task to
     somebody else. A card may leave its key off; a line has the room. */
  for (const id of ["_key", "_title"]) {
    if (columns.some((c) => c.id === id)) continue;
    const item = items.find((i) => i.id === id);
    if (!item) continue;
    columns.unshift({
      id,
      name: item.name,
      item,
      width: id === "_title" ? 0 : widthOf(item),
      track: trackOf(item),
      right: false,
      pin: null,
    });
  }

  const lead = (id: string) => {
    const at = columns.findIndex((c) => c.id === id);
    if (at > 0) columns.unshift(columns.splice(at, 1)[0]);
  };
  lead("_title");
  lead("_key");

  /* The leading run of key and title stays put. The gap between two columns
     belongs to the one on its left, so a pinned cell covers it and nothing
     shows through the seam. */
  let left = 0;
  for (const column of columns) {
    if (column.id !== "_key" && column.id !== "_title") break;
    column.pin = left;
    left += column.width + LIST_GAP;
  }

  return columns;
}

/**
 * The one grid template the header and every row share. Written once onto the
 * grid, and the header and the rows are subgrids of it, so a column and its
 * heading cannot drift.
 *
 * A column is as wide as what it holds, up to its width: a column sized by its
 * type gave "S" the room of "Second Person", and the title, which is what
 * people read a list for, paid for it. The title too is as wide as the
 * longest one, up to `TITLE_MAX_WIDTH`, so the properties sit beside the
 * names and not across a gap. When the window is short of room the title is
 * the one track that gives, down to its floor. The key keeps a fixed width,
 * because the title is held in place just after it.
 *
 * It ends in a track nothing is drawn in. Something has to take up the slack
 * on a wide window, and a table takes it at the end — the alternative is the
 * title growing to half the screen and the properties huddling at the far
 * right.
 */
export function listTemplate(columns: ListColumn[]): string {
  const tracks = columns.map((c) =>
    c.track !== null
      ? c.track
      : c.width === 0
        ? `minmax(min(${TITLE_MIN_WIDTH}px, ${TITLE_MIN_SHARE}), max-content)`
        : c.pin !== null
          ? `${c.width}px`
          : `fit-content(${c.width}px)`,
  );
  return [...tracks, "1fr"].join(" ");
}

/**
 * Whether a row would draw `next` as it drew `was`. A row reads a column's
 * track only to know whether it is sized, as `cellCap` does; the width itself
 * is the grid's template. So a held edge, which changes a track on every move,
 * changes nothing a row draws once every column is sized.
 */
export function sameForRows(was: ListColumn[], next: ListColumn[]): boolean {
  return (
    was.length === next.length &&
    was.every((a, i) => {
      const b = next[i];
      return (
        a.id === b.id &&
        a.item === b.item &&
        a.name === b.name &&
        a.width === b.width &&
        a.right === b.right &&
        a.pin === b.pin &&
        (a.track === null) === (b.track === null)
      );
    })
  );
}

/**
 * The most room one cell of a column may take, or null for the key, whose
 * track is fixed. The grid sizes a column to its widest cell, and a cell is
 * never squeezed below what it holds, so the ceiling has to be on every cell:
 * on the track alone, one long value would widen the column past it. The
 * title's is `TITLE_MAX_WIDTH`, because its track is as wide as the longest
 * title and a long one must not push the properties off the window.
 */
export function cellCap(column: ListColumn): number | string | null {
  /* A sized track is that wide whatever it holds, so a cell fills it and no more. */
  if (column.track !== null) return "100%";
  if (column.width === 0) return TITLE_MAX_WIDTH;
  return column.pin === null ? column.width : null;
}

/**
 * Which way a heading's arrow points: up when the small end comes first, down
 * when the big end does. It follows what the words say, not the bare
 * direction. A select's own order puts its top option first, Urgent before
 * Low, which is the big end; so is a ticked box. Read off `asc` alone,
 * "Reverse order" drew Low at the top under an arrow people read as "highest
 * first".
 */
const BIG_END_FIRST: ReadonlySet<CardKind> = new Set(["select", "flag"]);

export function sortArrow(item: CardItem, direction: SortDirection): "up" | "down" {
  const ascending = direction === "asc";
  return BIG_END_FIRST.has(item.kind) === ascending ? "down" : "up";
}

/**
 * How a column can read on a list, in the order the Columns drawer offers
 * them. A colour alone and a face alone are a card's looks: `buildRow` gives
 * them their names back, so the drawer offers only what a row draws, and
 * names the looks by what a person sees in a table.
 */
const LIST_LOOKS: Partial<Record<CardKind, { id: CardMode; label: string }[]>> = {
  select: [
    { id: "both", label: "Dot and name" },
    { id: "fill", label: "Filled" },
    { id: "text", label: "Name only" },
  ],
  person: [
    { id: "both", label: "Face and name" },
    { id: "text", label: "Name only" },
  ],
};

export function listLooks(kind: CardKind): { id: CardMode; label: string }[] {
  return LIST_LOOKS[kind] ?? MODES_FOR_KIND[kind];
}

/** The look a column wears on a list, which is the card's but for the two a row names. */
export function listLookOf(item: CardItem): CardMode {
  return item.mode === "colour" || item.mode === "avatar" ? "both" : item.mode;
}

/**
 * A column ticked on or off in the Columns drawer. Off is the card's off, so
 * the list and the card agree. On puts the row at the home of its kind,
 * because the list draws every place as a column and a card has to put it
 * somewhere; a kind whose home is off goes to the footer. The description is
 * no column: on, it reads under the title, which is the body of a card.
 */
export function showColumn(view: CardView, item: CardItem, on: boolean): CardView {
  if (!on) return setCardPlace(view, item.id, "off");
  if (item.id === "_desc") return setCardPlace(view, item.id, "body");
  const home = fallbackRow(item.kind).place;
  return setCardPlace(view, item.id, home === "off" || home === "title" ? "footerL" : home);
}

/** Whether a row of the card is a column of the list. The edge is a stripe. */
export function isColumn(item: CardItem): boolean {
  return item.place !== "off" && item.place !== "edge";
}
