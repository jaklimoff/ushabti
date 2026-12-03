import { and, eq, ne } from "drizzle-orm";
import { viewLenses, views } from "@/db/schema";
import { HttpError } from "@/lib/auth";
import {
  body,
  broadcast,
  clientIdOf,
  guard,
  humanOnly,
  json,
  adminOnly,
  mayOnly,
  route,
  str,
} from "@/lib/api";
import { filtersTooBig, groupsAnew, readFilters, startsOnCurrent } from "@/lib/filters";
import { readNested, readStartFolded } from "@/lib/fold";
import { byPos } from "@/lib/order";
import {
  groupPropertyId,
  loadProperties,
  projectToday,
  viewProjectId,
  withProjectLock,
} from "@/lib/queries";
import { rankBetween } from "@/lib/rank";
import { readSort } from "@/lib/sort";
import { readTimelineDates } from "@/lib/timeline";
import { VIEW_KINDS, type ViewKind } from "@/lib/types";

type Ctx = { params: Promise<{ viewId: string }> };

export const PATCH = route<Ctx>(async (req, ctx) => {
  const { viewId } = await ctx.params;
  const projectId = await viewProjectId(viewId);
  if (!projectId) throw new HttpError(404, "View not found.");
  const { user, membership } = await guard(projectId);
  // The rest of a view is a person's already, so for an agent the switch covers it all.
  mayOnly(user, membership, "structure");

  const input = await body<{
    name?: string;
    kind?: string;
    groupById?: string | null;
    filters?: unknown;
    sort?: unknown;
    startFolded?: unknown;
    nested?: unknown;
    dates?: unknown;
    afterId?: string | null;
    isDefault?: boolean;
  }>(req);
  /* Nothing but the view row decides what the properties are, so they are
     read before the lock, as the promote reads them. */
  const properties =
    input.filters !== undefined ||
    input.sort !== undefined ||
    input.startFolded !== undefined ||
    input.dates !== undefined ||
    input.groupById !== undefined
      ? await loadProperties(projectId)
      : [];

  /* The read and the write are one step. A sort written from a snapshot of the
     view that a promote changed in between would put the old rules back, and
     two calls naming a main view at once would leave the project with two. */
  const wrote = await withProjectLock(projectId, async (tx) => {
    const patch: Record<string, unknown> = {};

    const [current] = await tx.select().from(views).where(eq(views.id, viewId)).limit(1);
    if (!current) throw new HttpError(404, "View not found.");

    if (input.name !== undefined) patch.name = str(input.name, "View name", { max: 40 });

    if (input.kind !== undefined) {
      if (!(VIEW_KINDS as readonly string[]).includes(input.kind))
        throw new HttpError(400, "A view is a board, a list, a roadmap or a timeline.");
      patch.kind = input.kind;
    }

    /* A board is its columns and a roadmap its rows. Turning a list into one
       without a property to make them from would leave a screen with nothing
       on it. */
    const kind = "kind" in patch ? (patch.kind as ViewKind) : (current.kind as ViewKind);
    if (input.groupById !== undefined) {
      patch.groupById =
        input.groupById === null || input.groupById === ""
          ? null
          : await groupPropertyId(projectId, input.groupById, kind, tx);
    }

    /* `??` cannot be used here: a list clearing its grouping writes null on
       purpose, and null is exactly what `??` reads as "nothing was said". */
    const groupById = "groupById" in patch ? (patch.groupById as string | null) : current.groupById;
    if (kind === "board" && !groupById)
      throw new HttpError(400, "A board needs a property to make its columns from.");
    if (kind === "roadmap") {
      if (!groupById) throw new HttpError(400, "A roadmap needs a select property to draw.");
      // A board grouped by a person keeps its property; a roadmap cannot read one.
      if (!("groupById" in patch)) await groupPropertyId(projectId, groupById, kind, tx);
    }

    /* A board that a person has just grouped by an iteration opens on the
       sprint that is on now, in this same write, so no second request can
       show every sprint first. An agent does not write filters, so it does
       not get this one either. */
    const grouped = user.kind === "human" && groupsAnew(current, { kind, groupById });

    if (
      input.filters !== undefined ||
      input.sort !== undefined ||
      input.startFolded !== undefined ||
      input.nested !== undefined ||
      input.dates !== undefined ||
      grouped
    ) {
      let config = {
        ...((current.config ?? {}) as {
          filters?: unknown;
          sort?: unknown;
          startFolded?: unknown;
          nested?: unknown;
          dates?: unknown;
        }),
      };

      if (input.dates !== undefined) {
        /* The same reading the board does, so a pointer to a property that is
           not a date is never saved. A board keeps the pair unread, as a list
           keeps its grouping, so turning it back into a timeline restores it. */
        config = { ...config, dates: readTimelineDates(input.dates, properties) };
      }

      if (input.filters !== undefined) {
        // A filter says what everybody on this board can see. An agent writes
        // values all day; it does not get to hide the work from the people.
        humanOnly(user);
        // The same reading the board does. A rule this cannot make sense of is
        // dropped here rather than saved and ignored for ever afterwards.
        const tooBig = filtersTooBig(input.filters);
        if (tooBig) throw new HttpError(400, tooBig);
        config = { ...config, filters: readFilters(input.filters, properties) };
      }

      if (input.sort !== undefined) {
        /* No `humanOnly` here, and on purpose. A filter is guarded because it
           hides work from the people; a sort hides nothing and shows every
           task either way, so it sits with the grouping property rather than
           with the filters. The same reading the board does, so a column that
           is gone cannot be saved as an order. */
        config = { ...config, sort: readSort(input.sort, properties) };
      }

      if (input.startFolded !== undefined) {
        /* What the team sees first is the people's call, for the reason a
           filter is. Read against the grouping this same write leaves behind,
           so an option of another property is never saved. */
        humanOnly(user);
        config = {
          ...config,
          startFolded: readStartFolded(input.startFolded, groupById, properties),
        };
      }

      if (input.nested !== undefined) {
        /* How the team's list reads is the people's call, as the starting
           fold is. */
        humanOnly(user);
        config = { ...config, nested: readNested(input.nested) };
      }

      const group = grouped ? properties.find((p) => p.id === groupById) : undefined;
      if (group) {
        const [lens] = await tx
          .select({ filters: viewLenses.filters })
          .from(viewLenses)
          .where(and(eq(viewLenses.userId, user.id), eq(viewLenses.viewId, viewId)))
          .limit(1);
        config = {
          ...config,
          filters: startsOnCurrent(
            readFilters(config.filters, properties),
            group,
            await projectToday(projectId, tx),
            readFilters(lens?.filters, properties),
          ),
        };
      }

      patch.config = config;
    }

    /*
     * A project has one main view: the one a board opens on, and the one view
     * that cannot be deleted. So naming a new one takes the word off the old
     * one in the same transaction, under the lock, so a second call waits and
     * then sees the first one's main view — a board with two, or with none,
     * answers "which view opens?" twice. There is no way to say "not this
     * one", because that would leave the project with no answer at all.
     */
    if (input.isDefault !== undefined) {
      adminOnly(user, membership, "change the main view");
      if (!input.isDefault)
        throw new HttpError(
          400,
          "Make another view the main one instead. A project always has one.",
        );
      await tx
        .update(views)
        .set({ isDefault: false })
        .where(and(eq(views.projectId, projectId), eq(views.isDefault, true)));
      await tx
        .update(views)
        .set({ ...patch, isDefault: true })
        .where(eq(views.id, viewId));
      return true;
    }

    /* A drag says which view this one landed after, never a rank: the rank is
       worked out here under the project lock, exactly as a property's is.
       Null means the front of the strip. */
    if (input.afterId !== undefined) {
      const siblings = await tx
        .select({ id: views.id, position: views.position })
        .from(views)
        .where(and(eq(views.projectId, projectId), ne(views.id, viewId)))
        .orderBy(byPos(views.position));
      const index = input.afterId ? siblings.findIndex((s) => s.id === input.afterId) : -1;
      const before = index >= 0 ? siblings[index].position : null;
      const after = siblings[index + 1]?.position ?? null;
      await tx
        .update(views)
        .set({ ...patch, position: rankBetween(before, after) })
        .where(eq(views.id, viewId));
      return true;
    }

    if (Object.keys(patch).length === 0) return false;
    await tx.update(views).set(patch).where(eq(views.id, viewId));
    return true;
  });

  if (wrote) await broadcast({ projectId, scope: "board", clientId: clientIdOf(req) });
  return json({ ok: true });
});

export const DELETE = route<Ctx>(async (req, ctx) => {
  const { viewId } = await ctx.params;
  const projectId = await viewProjectId(viewId);
  if (!projectId) throw new HttpError(404, "View not found.");
  const { user, membership } = await guard(projectId);
  adminOnly(user, membership, "delete a view");

  /* Under the lock, and in one statement that cannot delete the main view:
     a view made the main one between a check and the delete would leave the
     project with none. */
  await withProjectLock(projectId, async (tx) => {
    const gone = await tx
      .delete(views)
      .where(and(eq(views.id, viewId), eq(views.isDefault, false)))
      .returning({ id: views.id });
    if (gone.length > 0) return;
    const [view] = await tx
      .select({ isDefault: views.isDefault })
      .from(views)
      .where(eq(views.id, viewId))
      .limit(1);
    if (!view) throw new HttpError(404, "View not found.");
    throw new HttpError(400, "The main view cannot be deleted.");
  });
  await broadcast({ projectId, scope: "board", clientId: clientIdOf(req) });
  return json({ ok: true });
});
