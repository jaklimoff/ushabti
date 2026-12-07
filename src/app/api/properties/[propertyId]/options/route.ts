import { eq } from "drizzle-orm";
import { byPos } from "@/lib/order";
import { db } from "@/db";
import { properties, propertyOptions } from "@/db/schema";
import { HttpError } from "@/lib/auth";
import {
  adminOnly,
  body,
  broadcast,
  clientIdOf,
  guard,
  json,
  mayOnly,
  route,
  str,
} from "@/lib/api";
import { propertyProjectId, withProjectLock } from "@/lib/queries";
import { nextPaletteColor } from "@/lib/colors";
import { rankAfter } from "@/lib/rank";
import { takenBy, takenSaid } from "@/lib/option-name";
import { datesClash, namesOptionDates, ONLY_SELECT, readOptionDates } from "@/lib/option-dates";
import { isSelect, hasOptions } from "@/lib/types";
import { readIconInput } from "@/lib/option-icons";
import { MAX_OPTION_NAME } from "@/lib/limits";

type Ctx = { params: Promise<{ propertyId: string }> };

export const POST = route<Ctx>(async (req, ctx) => {
  const { propertyId } = await ctx.params;
  const projectId = await propertyProjectId(propertyId);
  if (!projectId) throw new HttpError(404, "Property not found.");
  const { user, membership } = await guard(projectId);
  mayOnly(user, membership, "structure");

  const [prop] = await db
    .select({ name: properties.name, type: properties.type })
    .from(properties)
    .where(eq(properties.id, propertyId))
    .limit(1);
  if (!hasOptions(prop.type)) {
    throw new HttpError(400, "Only select properties have options.");
  }

  const input = await body<Record<string, unknown>>(req);
  // An option born shipped is a ship, so it is an admin's, as on the PATCH.
  if (input.shippedAt !== undefined) adminOnly(user, membership, "ship or unship an option");
  const name = str(input.name, "Option name", { max: MAX_OPTION_NAME });
  const dates = readOptionDates(input);
  if ("error" in dates) throw new HttpError(400, dates.error);
  if (namesOptionDates(input) && !isSelect(prop.type)) throw new HttpError(400, ONLY_SELECT);
  const clash = datesClash({
    startAt: dates.patch.startAt ?? null,
    targetAt: dates.patch.targetAt ?? null,
  });
  if (clash) throw new HttpError(400, clash);
  const icon = readIconInput(input.icon);
  if ("error" in icon) throw new HttpError(400, icon.error);

  const option = await withProjectLock(projectId, async (tx) => {
    const siblings = await tx
      .select({
        name: propertyOptions.name,
        color: propertyOptions.color,
        position: propertyOptions.position,
      })
      .from(propertyOptions)
      .where(eq(propertyOptions.propertyId, propertyId))
      .orderBy(byPos(propertyOptions.position));

    // A double Enter, or two people at once, would otherwise make two columns.
    const taken = takenBy(siblings, name);
    if (taken) throw new HttpError(409, takenSaid(prop.name, taken.name));

    const color =
      typeof input.color === "string" && /^#[0-9a-fA-F]{6}$/.test(input.color)
        ? input.color
        : nextPaletteColor(siblings.map((s) => s.color));

    const [row] = await tx
      .insert(propertyOptions)
      .values({
        propertyId,
        name,
        color,
        icon: icon.icon ?? null,
        position: rankAfter(siblings.at(-1)?.position ?? null),
        ...dates.patch,
      })
      .returning();
    return row;
  });

  await broadcast({ projectId, scope: "board", clientId: clientIdOf(req) });
  return json({ option }, 201);
});
