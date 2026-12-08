import { and, eq, inArray, sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import { projects, properties, views } from "@/db/schema";
import { HttpError } from "@/lib/auth";
import { GROUPED_KINDS, type TaskValue } from "@/lib/types";
import { readCadenceInput } from "@/lib/cadence";
import { readIconInput } from "@/lib/option-icons";
import { HEX_COLOR } from "@/lib/colors";
import {
  body,
  broadcast,
  clientIdOf,
  guard,
  json,
  adminOnly,
  mayOnly,
  route,
  str,
} from "@/lib/api";
import { fallbackRow, KIND_OF_TYPE, readCardView, setCardPlace } from "@/lib/card-view";
import {
  defaultGroupById,
  loadProperties,
  propertyProjectId,
  withProjectLock,
  type Tx,
} from "@/lib/queries";
import { dropHidden, lockTasks, projectTaskIds } from "@/lib/hidden";
import { moveRow } from "@/lib/row-order-write";
import { canStartAs, carriesValue, readDefault, readTypeBy, readWhen, readWhens } from "@/lib/when";

type Ctx = { params: Promise<{ propertyId: string }> };

export const PATCH = route<Ctx>(async (req, ctx) => {
  const { propertyId } = await ctx.params;
  const projectId = await propertyProjectId(propertyId);
  if (!projectId) throw new HttpError(404, "Property not found.");
  const { user, membership } = await guard(projectId);
  // All an agent may write here is a name, a place and showing on the card.
  mayOnly(user, membership, "structure");

  const input = await body<{
    name?: string;
    showOnCard?: boolean;
    dated?: boolean;
    cadence?: { length?: unknown };
    icon?: unknown;
    color?: unknown;
    when?: unknown;
    defaults?: unknown;
    reverseName?: unknown;
    afterId?: string | null;
  }>(req);
  const patch: Record<string, unknown> = {};
  /* Each part of the config is merged onto what the part before it left, so a
     request that carries two of them keeps both. */
  let config: SQL = sql`${properties.config}`;
  let configChanged = false;
  const mergeConfig = (next: (current: SQL) => SQL) => {
    config = next(config);
    configChanged = true;
  };

  if (input.name !== undefined) patch.name = str(input.name, "Property name", { max: 40 });

  /* Whether the options carry dates is the shape of the property, so it is an
     admin's, and a person's. It is merged into the config rather than put over
     it, so nothing else the config holds is lost. */
  if (input.dated !== undefined) {
    adminOnly(user, membership, "say whether options carry dates");
    if (typeof input.dated !== "boolean") throw new HttpError(400, "Dated must be true or false.");
    const [row] = await db
      .select({ type: properties.type })
      .from(properties)
      .where(eq(properties.id, propertyId));
    // An iteration always carries dates, so the switch is a plain select's alone.
    if (row?.type !== "select") {
      throw new HttpError(400, "Only the options of a select can carry dates.");
    }
    mergeConfig((c) => sql`${c} || ${JSON.stringify({ dated: input.dated })}::jsonb`);
  }

  /* The cadence is the shape of an iteration, so it is an admin's too. It is
     merged into what is saved; an `ahead` an older release wrote goes. */
  if (input.cadence !== undefined) {
    adminOnly(user, membership, "change the cadence");
    if (!input.cadence || typeof input.cadence !== "object") {
      throw new HttpError(400, "The cadence must be an object with a length.");
    }
    const read = readCadenceInput(input.cadence);
    if ("error" in read) throw new HttpError(400, read.error);
    const [row] = await db
      .select({ type: properties.type })
      .from(properties)
      .where(eq(properties.id, propertyId));
    if (row?.type !== "iteration")
      throw new HttpError(400, "Only a sprint property has a cadence.");
    mergeConfig(
      (c) => sql`${c} || jsonb_build_object('cadence',
      (coalesce(${properties.config} -> 'cadence', '{}'::jsonb) - 'ahead') || ${JSON.stringify(read.patch)}::jsonb)`,
    );
  }

  /* A checkbox's icon is how it reads on a card, so it needs no more than the
     structure right every change here needs. It is checked as an option's is;
     null clears it. */
  if (input.icon !== undefined) {
    const read = readIconInput(input.icon);
    if ("error" in read) throw new HttpError(400, read.error);
    const [row] = await db
      .select({ type: properties.type })
      .from(properties)
      .where(eq(properties.id, propertyId));
    if (row?.type !== "checkbox") throw new HttpError(400, "Only a checkbox carries an icon.");
    mergeConfig((c) => sql`${c} || ${JSON.stringify({ icon: read.icon })}::jsonb`);
  }

  /* Its colour is the ink of that icon, and is checked as an option's colour
     is; null takes it back to the ink of words. */
  if (input.color !== undefined) {
    if (input.color !== null && (typeof input.color !== "string" || !HEX_COLOR.test(input.color))) {
      throw new HttpError(400, "The colour must look like #3fb0c8.");
    }
    const [row] = await db
      .select({ type: properties.type })
      .from(properties)
      .where(eq(properties.id, propertyId));
    if (row?.type !== "checkbox") throw new HttpError(400, "Only a checkbox carries a colour.");
    mergeConfig((c) => sql`${c} || ${JSON.stringify({ color: input.color })}::jsonb`);
  }

  /* The name the other side reads is a name, so it asks what renaming asks
     and no more. Empty or null takes it off, and the other side reads under
     the property's own name again. */
  if (input.reverseName !== undefined) {
    if (input.reverseName !== null && typeof input.reverseName !== "string") {
      throw new HttpError(400, "The reverse name must be words, or null.");
    }
    const said = (input.reverseName ?? "").trim();
    if (said.length > 40) throw new HttpError(400, "The reverse name is at most 40 characters.");
    const [row] = await db
      .select({ type: properties.type })
      .from(properties)
      .where(eq(properties.id, propertyId));
    if (row?.type !== "relation") {
      throw new HttpError(400, "Only a Tasks property has a reverse name.");
    }
    mergeConfig((c) =>
      said
        ? sql`${c} || ${JSON.stringify({ reverseName: said })}::jsonb`
        : sql`(${c}) - 'reverseName'`,
    );
  }

  /* When a property shows is the shape of the project, so it is an admin's.
     It goes through the same reader the board does, so a rule that would read
     as always shown is refused rather than kept to surprise somebody later,
     and so is one that closes a circle of rules. Null clears it. */
  if (input.when !== undefined) {
    adminOnly(user, membership, "say when a property shows");
    if (input.when === null) mergeConfig((c) => sql`(${c}) - 'when'`);
  }

  /* What a new task starts with is the shape of the project, so it is an
     admin's. It is checked against the Type under the lock, below. */
  if (input.defaults !== undefined) adminOnly(user, membership, "say what a new task starts with");

  if (configChanged) patch.config = config;

  /* The rule is read under the project lock, against the rules as that lock
     sees them. Read outside it, two rules written at once each found no
     circle, and together they closed one. */
  const writeWhen = async (tx: Tx) => {
    if (input.when === undefined || input.when === null) return;
    const all = await loadProperties(projectId, tx);
    const when = readWhen(input.when, all, propertyId);
    if (!when) {
      throw new HttpError(
        400,
        "Shown when must name another select of this project and some of its options.",
      );
    }
    const after = readWhens(
      all.map((p) => (p.id === propertyId ? { ...p, config: { ...p.config, when } } : p)),
    );
    if (!after.find((p) => p.id === propertyId)?.config.when) {
      throw new HttpError(
        400,
        "That rule closes a circle: the properties in it would hide each other.",
      );
    }
    mergeConfig((c) => sql`${c} || ${JSON.stringify({ when })}::jsonb`);
    patch.config = config;
  };

  /* Each type is merged on its own, so two admins on two types keep both.
     A value that would not read back is refused rather than kept to read as
     none: the person who set it would see it vanish. Nothing, or an empty
     value, clears that type's default. */
  const writeDefaults = async (tx: Tx) => {
    if (input.defaults === undefined) return;
    const raw = input.defaults;
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
      throw new HttpError(400, "Defaults must be an object of type option ids and values.");
    }
    const [project] = await tx
      .select({ typeBy: projects.typeBy })
      .from(projects)
      .where(eq(projects.id, projectId));
    const all = await loadProperties(projectId, tx);
    const property = all.find((p) => p.id === propertyId);
    const typeById = readTypeBy(project?.typeBy, all);
    if (!property) throw new HttpError(404, "Property not found.");
    if (!canStartAs(property.type) || property.id === typeById) {
      throw new HttpError(400, `${property.name} cannot carry a value a new task starts with.`);
    }
    const types = all.find((p) => p.id === typeById)?.options ?? [];
    const changes: Record<string, TaskValue> = {};
    for (const [optionId, value] of Object.entries(raw as Record<string, unknown>)) {
      if (!types.some((o) => o.id === optionId)) {
        throw new HttpError(400, "A default must name a type of this project.");
      }
      if (!carriesValue(value as TaskValue)) {
        changes[optionId] = null;
        continue;
      }
      const read = readDefault(value, property);
      if (read === undefined || JSON.stringify(read) !== JSON.stringify(value)) {
        throw new HttpError(400, `That is not a value ${property.name} can start with.`);
      }
      changes[optionId] = read;
    }
    mergeConfig(
      (c) => sql`${c} || jsonb_build_object('defaults', jsonb_strip_nulls(
      coalesce(${properties.config} -> 'defaults', '{}'::jsonb) || ${JSON.stringify(changes)}::jsonb))`,
    );
    patch.config = config;
  };

  /* A rule that hides a property takes its values with it, in the same
     transaction. Settings asked first, with the count. A rule taken away
     usually shows more, but it can let a rule elsewhere out of a circle,
     and that one then hides, so a clear is checked too. */
  const dropForRule = async (tx: Tx) => {
    if (input.when === undefined) return async () => {};
    const taskIds = await projectTaskIds(tx, projectId);
    return (await dropHidden(tx, { projectId, taskIds, actorId: user.id })).ring;
  };

  /* The rule is checked before anything is written, so a refused rule
     leaves the card view as it was too. */
  if (
    input.afterId !== undefined ||
    Object.keys(patch).length > 0 ||
    input.when !== undefined ||
    input.defaults !== undefined
  ) {
    /* The project lock, as a create and an import take it: a task written
       beside a rule is either in the list the rule drops from, or reads it. */
    const ring = await withProjectLock(projectId, async (tx) => {
      await writeWhen(tx);
      await writeDefaults(tx);
      if (Object.keys(patch).length > 0) {
        await tx.update(properties).set(patch).where(eq(properties.id, propertyId));
      }
      /* The move of the one order, as the row route makes it: the built-ins
         sit among the properties, so a rank made from the properties alone
         could be one a built-in holds. */
      if (input.afterId !== undefined) {
        await moveRow(tx, projectId, propertyId, input.afterId);
      }
      return dropForRule(tx);
    });
    await ring();
  }

  /* Where a property sits on a card belongs to the card view, so this writes
     there. It is the short way to say it: off the card, or back where its kind
     belongs. The card view page says the rest. */
  if (input.showOnCard !== undefined) {
    await setShownOnCard(projectId, propertyId, !!input.showOnCard);
  }

  await broadcast({ projectId, scope: "board", clientId: clientIdOf(req) });
  return json({ ok: true });
});

/**
 * Takes one property off the card, or puts it back where its kind belongs.
 *
 * It reads the whole card view and writes it back, so it runs under the
 * project lock, as the card view route and a Look copy do: two writes that
 * each read the old card view would keep only the last one.
 */
async function setShownOnCard(projectId: string, propertyId: string, shown: boolean) {
  await withProjectLock(projectId, async (tx) => {
    const [project] = await tx
      .select({ cardView: projects.cardView })
      .from(projects)
      .where(eq(projects.id, projectId));
    const propertyList = await loadProperties(projectId, tx);
    const groupById = await defaultGroupById(projectId, tx);

    const property = propertyList.find((p) => p.id === propertyId);
    if (!property) return;

    const current = readCardView(project?.cardView, propertyList, groupById);
    if (!shown) {
      await tx
        .update(projects)
        .set({ cardView: setCardPlace(current, propertyId, "off") })
        .where(eq(projects.id, projectId));
      return;
    }

    if (current.rows[propertyId]?.place !== "off") return;
    const fallback = fallbackRow(KIND_OF_TYPE[property.type]);
    /* A kind that starts off the card still has to land somewhere when asked
       to show: the quiet end, where every newcomer goes. */
    const home = fallback.place === "off" ? { ...fallback, place: "footerL" as const } : fallback;
    const next = {
      ...current,
      rows: { ...current.rows, [propertyId]: home },
    };
    await tx.update(projects).set({ cardView: next }).where(eq(projects.id, projectId));
  });
}

export const DELETE = route<Ctx>(async (req, ctx) => {
  const { propertyId } = await ctx.params;
  const projectId = await propertyProjectId(propertyId);
  if (!projectId) throw new HttpError(404, "Property not found.");
  const { user, membership } = await guard(projectId);
  adminOnly(user, membership, "delete a property");

  /* A rule that named this property goes with it, which can let another rule
     out of a circle to hide values on any task. So every task is checked in
     the same transaction, under the lock a rule write takes. The
     grouping check sits under it too, or a view could start grouping by the
     property between the check and the delete. */
  const ring = await withProjectLock(projectId, async (tx) => {
    // A board is meaningless without its grouping property, so deleting the
    // property would take the view with it. Say so instead of doing it quietly.
    //
    // Only a board and a roadmap are counted, because only they read it. A list
    // remembers a property so that turning it back into a board restores the
    // same columns, but it never reads one — and a remembered word must not pin
    // a property nobody is grouping by. The foreign key clears it if the
    // property does go.
    const used = await tx
      .select({ name: views.name })
      .from(views)
      .where(
        and(
          eq(views.projectId, projectId),
          eq(views.groupById, propertyId),
          inArray(views.kind, [...GROUPED_KINDS]),
        ),
      );
    if (used.length) {
      const names = used.map((v) => `"${v.name}"`).join(", ");
      throw new HttpError(
        400,
        used.length === 1
          ? `The view ${names} groups by this property. Point it at another property first.`
          : `These views group by this property: ${names}. Point them at another property first.`,
      );
    }

    const taskIds = await projectTaskIds(tx, projectId);
    await lockTasks(tx, taskIds);
    await tx.delete(properties).where(eq(properties.id, propertyId));
    return (await dropHidden(tx, { projectId, taskIds, actorId: user.id })).ring;
  });
  await ring();
  await broadcast({ projectId, scope: "board", clientId: clientIdOf(req) });
  return json({ ok: true });
});
