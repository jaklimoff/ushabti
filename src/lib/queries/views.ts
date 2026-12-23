import "server-only";
import { byPos } from "@/lib/order";
import { eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { projects, properties, propertyOptions, views } from "@/db/schema";
import { mainBoardGroupById, ownCardView } from "../card-view";
import { readFilters } from "../filters";
import { readNested, readStartFolded } from "../fold";
import { readTimelineDates } from "../timeline";
import { readTimeZone, todayIn } from "../day";
import { readWhens } from "../when";
import { readLensSort, readSort } from "../sort";
import { readLensWidths } from "../list-view";
import { readLensBoardWidth } from "../board-width";
import { readOptionIcon } from "../option-icons";
import { VIEW_KINDS } from "../types";
import type { PropertyOptionDTO, PropertyDTO, PropertyType, ViewDTO, ViewKind } from "../types";
import { type Tx } from "./rank-locks";

type ViewRow = typeof views.$inferSelect;

/**
 * A view as the board sees it. The filters go through `readFilters`, so a rule
 * whose property or option was deleted never leaves this function. That is the
 * only cleanup there is: nothing rewrites a view when a property goes.
 *
 * `lens` is the rules the person reading added to this view, and only theirs,
 * with the order they picked and the widths they dragged beside them. It is
 * read the same way and for the same reason: a lens is saved once and read for
 * months, so it outlives the property it names just as a view's rule does.
 * Nothing is passed for an agent, which has no lens.
 */
export function toViewDTO(row: ViewRow, propertyList: PropertyDTO[], lens?: unknown): ViewDTO {
  return {
    id: row.id,
    name: row.name,
    /* A word nobody recognises is a board, which is what every view was
       before this column existed. */
    kind: (VIEW_KINDS as readonly string[]).includes(row.kind) ? (row.kind as ViewKind) : "board",
    groupById: row.groupById,
    position: row.position,
    isDefault: row.isDefault,
    filters: readFilters((row.config as { filters?: unknown } | null)?.filters, propertyList),
    lens: readFilters(lens, propertyList),
    sort: readSort((row.config as { sort?: unknown } | null)?.sort, propertyList),
    lensSort: readLensSort(lens, propertyList),
    lensWidths: readLensWidths(lens, propertyList),
    lensBoardWidth: readLensBoardWidth(lens),
    startFolded: readStartFolded(
      (row.config as { startFolded?: unknown } | null)?.startFolded,
      row.groupById,
      propertyList,
    ),
    nested: readNested((row.config as { nested?: unknown } | null)?.nested),
    cardView: ownCardView(row.cardView, propertyList),
    dates: readTimelineDates((row.config as { dates?: unknown } | null)?.dates, propertyList),
  };
}

/**
 * The property the board is grouped by when nobody has chosen a view. The
 * default card view leaves it off the card, because the columns already say it.
 *
 * Only a board or a roadmap answers, as `mainBoardGroupById` decides. A list has
 * no columns to say it, so letting one answer would put a property back on
 * every card in a project that never arranged one — on the day somebody made
 * their main view a list.
 */
export async function defaultGroupById(projectId: string, tx?: Tx): Promise<string | null> {
  const rows = await (tx ?? db)
    .select({ groupById: views.groupById, isDefault: views.isDefault, kind: views.kind })
    .from(views)
    .where(eq(views.projectId, projectId))
    .orderBy(byPos(views.position));
  return mainBoardGroupById(rows);
}

/** What every read of an option selects, so the DTO is the same wherever it is sent. */
export const optionColumns = {
  id: propertyOptions.id,
  propertyId: propertyOptions.propertyId,
  name: propertyOptions.name,
  color: propertyOptions.color,
  icon: propertyOptions.icon,
  position: propertyOptions.position,
  startAt: propertyOptions.startAt,
  targetAt: propertyOptions.targetAt,
  shippedAt: propertyOptions.shippedAt,
  note: propertyOptions.note,
};

/**
 * The day in the project's zone, as the board reads it. A route that decides
 * by "current" asks this, so it answers for the same day the screen draws.
 */
export async function projectToday(projectId: string, tx?: Tx): Promise<string> {
  const [row] = await (tx ?? db)
    .select({ timeZone: projects.timeZone })
    .from(projects)
    .where(eq(projects.id, projectId))
    .limit(1);
  return todayIn(readTimeZone(row?.timeZone));
}

/**
 * The properties of a project, with their options.
 *
 * It takes a transaction for the one caller that has to read the board inside
 * the lock it is about to write under: an import reads the options it may land
 * on and then adds the ones it must, and a read from outside that transaction
 * could answer from before the import that went first.
 */
export async function loadProperties(projectId: string, tx?: Tx): Promise<PropertyDTO[]> {
  return readWhens(await loadRawProperties(projectId, tx));
}

/**
 * The properties with each rule as it was written. A rule a circle switches
 * off reads as none, so a question about a rule that may break that circle
 * has to start here, and read the rules again with its change in place.
 */
export async function loadRawProperties(projectId: string, tx?: Tx): Promise<PropertyDTO[]> {
  /* A transaction is one pg client, which runs one statement at a time: two
     at once is a warning on pg@8 and an error on pg@9. Without one, each read
     takes a client of its own from the pool. */
  if (tx) return rawWithOptions(await propertyRows(projectId, tx), await optionRows(projectId, tx));
  const [props, opts] = await Promise.all([propertyRows(projectId), optionRows(projectId)]);
  return rawWithOptions(props, opts);
}

/* One project's, or every project's of a list. */
const ofProjects = (column: typeof properties.projectId, projectIds: string | string[]) =>
  typeof projectIds === "string" ? eq(column, projectIds) : inArray(column, projectIds);

/** The properties of a project, or of several, in the one order. */
export function propertyRows(projectIds: string | string[], tx?: Tx) {
  return (tx ?? db)
    .select()
    .from(properties)
    .where(ofProjects(properties.projectId, projectIds))
    .orderBy(byPos(properties.position));
}

/** Their options, in their order. */
export function optionRows(projectIds: string | string[], tx?: Tx) {
  return (tx ?? db)
    .select(optionColumns)
    .from(propertyOptions)
    .innerJoin(properties, eq(properties.id, propertyOptions.propertyId))
    .where(ofProjects(properties.projectId, projectIds))
    .orderBy(byPos(propertyOptions.position));
}

type PropRow = typeof properties.$inferSelect;
type OptRow = Omit<PropertyOptionDTO, "icon"> & { propertyId: string; icon: string | null };

export function toOptionDTO(o: Omit<OptRow, "propertyId">): PropertyOptionDTO {
  return {
    id: o.id,
    name: o.name,
    color: o.color,
    icon: readOptionIcon(o.icon),
    position: o.position,
    startAt: o.startAt,
    targetAt: o.targetAt,
    shippedAt: o.shippedAt,
    note: o.note,
  };
}

export function withOptions(propRows: PropRow[], optRows: OptRow[]): PropertyDTO[] {
  /* Each rule is read afresh against the rest, so the board never carries a
     raw one. */
  return readWhens(rawWithOptions(propRows, optRows));
}

function rawWithOptions(propRows: PropRow[], optRows: OptRow[]): PropertyDTO[] {
  const optionsByProp = new Map<string, PropertyDTO["options"]>();
  for (const o of optRows) {
    const list = optionsByProp.get(o.propertyId) ?? [];
    list.push(toOptionDTO(o));
    optionsByProp.set(o.propertyId, list);
  }
  return propRows.map((p) => ({
    id: p.id,
    name: p.name,
    type: p.type as PropertyType,
    position: p.position,
    config: (p.config ?? {}) as PropertyDTO["config"],
    options: optionsByProp.get(p.id) ?? [],
  }));
}
