import { and, eq, ne, sql } from "drizzle-orm";
import { db } from "@/db";
import { attachments, projects } from "@/db/schema";
import { uniqueViolation } from "@/db/timeouts";
import { removeObjects } from "@/lib/attachment-rows";
import { HttpError } from "@/lib/auth";
import {
  body,
  broadcast,
  clientIdOf,
  guard,
  json,
  adminOnly,
  ownerOnly,
  signedInOnly,
  route,
  str,
} from "@/lib/api";
import { logActivityIn, type Ring } from "@/lib/activity";
import { AGENT_RULES_MAX } from "@/lib/agent-rules";
import { PROJECT_COLORS } from "@/lib/colors";
import { rulesHash } from "@/lib/agent-rules-hash";
import { isTimeZone, zoneRefused } from "@/lib/day";
import { retentionRefused } from "@/lib/file-retention";
import { sweepFiles } from "@/lib/file-sweep";
import { doneWhenRefused, readDoneWhen } from "@/lib/links";
import { readProgressBy } from "@/lib/progress";
import { readTypeBy } from "@/lib/when";
import { loadProperties } from "@/lib/queries";

type Ctx = { params: Promise<{ projectId: string }> };

export const PATCH = route<Ctx>(async (req, ctx) => {
  const { projectId } = await ctx.params;
  const { user, membership } = await guard(projectId);
  adminOnly(user, membership, "change the project");

  const input = await body<{
    name?: string;
    key?: string;
    color?: unknown;
    doneWhen?: unknown;
    progressBy?: unknown;
    typeBy?: unknown;
    timeZone?: string;
    publicChangelog?: unknown;
    agentRules?: unknown;
    baseAgentRules?: unknown;
    fileRetention?: unknown;
    apply?: unknown;
  }>(req);
  const patch: Record<string, unknown> = {};
  if (input.name !== undefined) patch.name = str(input.name, "Project name", { max: 80 });
  if (input.key !== undefined) {
    const key = str(input.key, "Project key", { max: 6 })
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, "");
    if (!key) throw new HttpError(400, "The project key needs at least one letter or digit.");
    patch.key = key;
  }
  /* Only a colour of the palette: each one keeps the key readable in dark
     ink, and a hex from elsewhere might not. */
  if (input.color !== undefined) {
    if (!PROJECT_COLORS.includes(input.color as (typeof PROJECT_COLORS)[number])) {
      throw new HttpError(400, "Pick one of the project colours.");
    }
    patch.color = input.color;
  }
  /*
   * What this project calls done, which is what makes a blocker stop
   * blocking. A row naming an option of another property is refused, and
   * what lands is what `readDoneWhen` reads, so an old `optionId` is stored
   * as a list of one. It is read afresh on the way out as well, because an
   * option may go afterwards. Null is "archived", which is the answer until
   * somebody says otherwise, and a list with nothing picked is null too.
   */
  if (input.doneWhen !== undefined) {
    if (input.doneWhen) {
      const properties = await loadProperties(projectId);
      const refused = doneWhenRefused(input.doneWhen, properties);
      if (refused) throw new HttpError(400, refused);
      patch.doneWhen = readDoneWhen(input.doneWhen, properties);
    } else {
      patch.doneWhen = null;
    }
  }
  /*
   * The number property a column's bar sums. A name that is not a number
   * property of this project is refused rather than swallowed: a save that
   * quietly became "count tasks" would move every bar and say nothing.
   */
  if (input.progressBy !== undefined) {
    if (input.progressBy === null || input.progressBy === "") {
      patch.progressBy = null;
    } else {
      const id = readProgressBy(input.progressBy, await loadProperties(projectId));
      if (!id) throw new HttpError(400, "Progress can only be counted by a number property.");
      patch.progressBy = id;
    }
  }
  /*
   * The select whose options are this project's types. Refused as
   * `progressBy` is: a save that quietly became "no Type" would take the
   * types grid away and say nothing.
   */
  if (input.typeBy !== undefined) {
    if (input.typeBy === null || input.typeBy === "") {
      patch.typeBy = null;
    } else {
      const id = readTypeBy(input.typeBy, await loadProperties(projectId));
      if (!id) throw new HttpError(400, "Types can only come from a select property.");
      patch.typeBy = id;
    }
  }
  /*
   * The zone this project's day is worked out in, which is what a relative
   * date rule means by "today". A name the runtime does not know is refused
   * here with one sentence rather than written and swallowed by the fallback
   * on the way out: a zone that silently became UTC would move every card on
   * a "due this week" board and say nothing.
   */
  if (input.timeZone !== undefined) {
    const zone = str(input.timeZone, "Time zone", { max: 60 });
    if (!isTimeZone(zone)) throw new HttpError(400, zoneRefused(zone));
    patch.timeZone = zone;
  }
  /* Whether the changelog answers strangers. `adminOnly` above already keeps
     it a person's, which it must be: it hands out a read of the project.
     A personal token must not, for the same reason. */
  if (input.publicChangelog !== undefined) {
    signedInOnly(user);
    if (typeof input.publicChangelog !== "boolean") {
      throw new HttpError(400, "Public changelog is on or off.");
    }
    patch.publicChangelog = input.publicChangelog;
  }
  /* The rules an agent obeys on this board. `adminOnly` above keeps them a
     person's: an agent token must not write its own rules. A personal token
     of the owner or an admin may, so one text can go to many boards from a
     script. That is the price: whoever holds the token, an agent too, can
     change what every agent of the board is told. A person who hands an
     agent their token hands it their role on the board. */
  let rules: string | null = null;
  if (input.agentRules !== undefined) {
    if (typeof input.agentRules !== "string") {
      throw new HttpError(400, "The agent rules are text.");
    }
    rules = input.agentRules.trim();
    if (rules.length > AGENT_RULES_MAX) {
      throw new HttpError(400, `The agent rules can be at most ${AGENT_RULES_MAX} characters.`);
    }
  }
  /* The rules the caller started from, as a task's description takes
     `baseDescription`. With it the save lands only while the rules still
     read so, and otherwise answers 409 with the saved text. Without it the
     last write wins, so a script that sends only the rules works as before. */
  let base: string | undefined;
  if (rules !== null && input.baseAgentRules !== undefined) {
    if (typeof input.baseAgentRules !== "string") {
      throw new HttpError(400, "The base agent rules are text.");
    }
    base = input.baseAgentRules.trim();
  }
  /*
   * How long an archived task keeps each kind of file. `adminOnly` above keeps
   * it the owner's or an admin's, because a rule here will remove files. Only
   * the kinds given are written, merged in the statement itself, so two admins
   * changing two kinds at once both land. A rule this code cannot read is
   * refused rather than stored, though the reader would forgive it.
   */
  if (input.fileRetention !== undefined) {
    const refused = retentionRefused(input.fileRetention);
    if (refused) throw new HttpError(400, refused);
    patch.fileRetention = sql`coalesce(${projects.fileRetention}, '{}'::jsonb) || ${JSON.stringify(input.fileRetention)}::jsonb`;
  }
  if (Object.keys(patch).length === 0 && rules === null) return json({ ok: true });

  /*
   * The patch, the rules and the rules line commit together, so a change
   * never lands without its line. The line goes last, after every statement
   * that can wait on a lock, so it cannot commit behind a watcher's cursor.
   *
   * The rules are written only where they differ, and the line follows only a
   * row that changed. Two admins saving the same words, or one blur that
   * changed nothing, write no line, so each line is one version an agent may
   * have been given. The line holds the words, because the row keeps only the
   * newest.
   */
  let ring: Ring;
  try {
    ring = await db.transaction(async (tx) => {
      /* Asked first, under the row's lock, so a refused save writes nothing
         else of the patch either. Words that already read as these are no
         clash: nothing is lost. */
      if (base !== undefined) {
        const [row] = await tx
          .select({ agentRules: projects.agentRules })
          .from(projects)
          .where(eq(projects.id, projectId))
          .for("no key update");
        const current = row?.agentRules ?? "";
        if (current !== base && current !== rules) throw new RulesClash(current);
      }
      if (Object.keys(patch).length > 0) {
        await tx.update(projects).set(patch).where(eq(projects.id, projectId));
      }
      if (rules === null) return async () => {};
      const changed = await tx
        .update(projects)
        .set({ agentRules: rules })
        .where(and(eq(projects.id, projectId), ne(projects.agentRules, rules)))
        .returning({ id: projects.id });
      if (changed.length === 0) return async () => {};
      return logActivityIn(tx, [
        {
          projectId,
          taskId: null,
          actorId: user.id,
          kind: "rules",
          data: { hash: rulesHash(rules), text: rules },
        },
      ]);
    });
  } catch (err) {
    if (err instanceof RulesClash) {
      return json({ error: "The agent rules changed while you typed.", current: err.current }, 409);
    }
    /* One address, one project: the index lets one project per key be
       public, and a turn-on or a rename that would make two is refused. */
    if (!isPublicKeyTaken(err)) throw err;
    const [row] = await db
      .select({ key: projects.key })
      .from(projects)
      .where(eq(projects.id, projectId));
    const key = (patch.key as string | undefined) ?? row?.key ?? "";
    throw new HttpError(409, `Another project with the key ${key} already has a public changelog.`);
  }
  await ring();
  await broadcast({ projectId, scope: "project", clientId: clientIdOf(req) });
  /* **Yes, apply** in Settings: the person was told these files go now, so
     they go before the answer rather than at the next hourly pass. */
  if (input.fileRetention !== undefined && input.apply === true) {
    const { removed } = await sweepFiles(new Date(), { projectId, wait: true });
    return json({ ok: true, removed });
  }
  return json({ ok: true });
});

/** Rules saved from a base they no longer hold. */
class RulesClash extends Error {
  constructor(readonly current: string) {
    super("The agent rules changed.");
  }
}

function isPublicKeyTaken(err: unknown): boolean {
  return uniqueViolation(err, "projects_public_changelog_key");
}

export const DELETE = route<Ctx>(async (req, ctx) => {
  const { projectId } = await ctx.params;
  const { user, membership } = await guard(projectId);
  ownerOnly(user, membership, "delete the project");
  /* The cascade would take the file rows and leave their objects behind, so
     the rows go first, in the same transaction, and the bucket after it. */
  const keys = await db.transaction(async (tx) => {
    const files = await tx
      .delete(attachments)
      .where(eq(attachments.projectId, projectId))
      .returning({ key: attachments.key });
    await tx.delete(projects).where(eq(projects.id, projectId));
    return files.map((f) => f.key);
  });
  removeObjects(keys);
  return json({ ok: true });
});
