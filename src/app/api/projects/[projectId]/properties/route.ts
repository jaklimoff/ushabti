import { eq } from "drizzle-orm";
import { byPos } from "@/lib/order";
import { properties, propertyOptions } from "@/db/schema";
import { HttpError } from "@/lib/auth";
import { body, broadcast, clientIdOf, guard, json, mayOnly, route, str } from "@/lib/api";
import { optionColumns, toOptionDTO, withProjectLock } from "@/lib/queries";
import { rankSequence } from "@/lib/rank";
import { hasOptions, PROPERTY_TYPES, type PropertyOptionDTO, type PropertyType } from "@/lib/types";
import { PALETTE } from "@/lib/colors";
import { OPTIONS_MAX, takenBy, takenSaid, tooManySaid } from "@/lib/option-name";
import { newPropertyRank } from "@/lib/row-order-write";
import { MAX_OPTION_NAME } from "@/lib/limits";

type Ctx = { params: Promise<{ projectId: string }> };

export const POST = route<Ctx>(async (req, ctx) => {
  const { projectId } = await ctx.params;
  // No `humanOnly`: an agent is a member, and a member may add a property. Deleting one stays a person admin's.
  const { user, membership } = await guard(projectId);
  mayOnly(user, membership, "structure");

  const input = await body<{ name?: string; type?: string; options?: string[] }>(req);
  const name = str(input.name, "Property name", { max: 40 });
  const type = input.type as PropertyType;
  if (!PROPERTY_TYPES.includes(type))
    throw new HttpError(400, "That property type does not exist.");

  const names =
    hasOptions(type) && Array.isArray(input.options)
      ? input.options
          .map((o) => (typeof o === "string" ? o.trim() : ""))
          .filter(Boolean)
          .map((o) => str(o, "Option name", { max: MAX_OPTION_NAME }))
      : [];
  // Refused whole: a list cut short loses the rest without a word.
  if (names.length > OPTIONS_MAX) throw new HttpError(400, tooManySaid(names.length));
  // Asked before the property is written, so a refused list makes nothing.
  names.forEach((n, i) => {
    const taken = takenBy(
      names.slice(0, i).map((earlier) => ({ name: earlier })),
      n,
    );
    if (taken) throw new HttpError(400, takenSaid(name, taken.name));
  });

  /* The first options go in the property's own transaction: a failed insert
     after it committed left a select with nothing to pick. */
  const { prop, options } = await withProjectLock(projectId, async (tx) => {
    const last = await tx
      .select({ position: properties.position })
      .from(properties)
      .where(eq(properties.projectId, projectId))
      .orderBy(byPos(properties.position));

    const [row] = await tx
      .insert(properties)
      .values({
        projectId,
        name,
        type,
        position: await newPropertyRank(tx, projectId, last.at(-1)?.position ?? null),
        config: {},
      })
      .returning();

    let made: PropertyOptionDTO[] = [];
    if (names.length) {
      const ranks = rankSequence(names.length);
      made = await tx
        .insert(propertyOptions)
        .values(
          names.map((n, i) => ({
            propertyId: row.id,
            name: n,
            color: PALETTE[i % PALETTE.length],
            position: ranks[i],
          })),
        )
        .returning(optionColumns)
        .then((rows) => rows.map(toOptionDTO));
    }
    return { prop: row, options: made };
  });

  await broadcast({ projectId, scope: "board", clientId: clientIdOf(req) });
  return json({ property: { ...prop, options } }, 201);
});
