import { eq, sql } from "drizzle-orm";
import { projects, taskLinks, tasks, taskValues } from "@/db/schema";
import { dropHidden } from "@/lib/hidden";
import {
  body,
  broadcast,
  clientIdOf,
  guard,
  json,
  mayOnly,
  optionalStr,
  readId,
  optionalBool,
  route,
  str,
} from "@/lib/api";
import { PARENT, parentRefusal } from "@/lib/links";
import {
  loadProperties,
  projectLinks,
  rankedTask,
  rankNeighbour,
  rankOnTheEnd,
  taskCards,
  withProjectLock,
} from "@/lib/queries";
import { rankBefore, rankBetween } from "@/lib/rank";
import type { TaskValue } from "@/lib/types";
import { coerceValue, loadProperty, optionsOf } from "@/lib/values";
import { readDefaults, readTypeBy, startsWith, withoutHidden } from "@/lib/when";
import { MAX_TITLE } from "@/lib/limits";

type Ctx = { params: Promise<{ projectId: string }> };

export const POST = route<Ctx>(async (req, ctx) => {
  const { projectId } = await ctx.params;
  const { user, membership } = await guard(projectId);
  mayOnly(user, membership, "create");

  const input = await body<{
    title?: string;
    description?: string;
    values?: Record<string, unknown>;
    /** Put the new task straight after this one. Used by the column "+" button. */
    afterId?: string | null;
    atTop?: unknown;
    /**
     * Make the new task a part of this one. A filter "Parent is X" seeds it.
     * A parent that is gone, archived, on another board or a part itself is
     * left out and the task is written with no parent, as a seed the server
     * would not take is never the reason a task is lost.
     */
    parentId?: string | null;
  }>(req);

  const title = str(input.title, "Title", { max: MAX_TITLE });
  const atTop = optionalBool(input.atTop, "atTop");
  const askedParent =
    input.parentId === undefined || input.parentId === null ? null : readId(input.parentId, "task");
  const description = optionalStr(input.description, "Description") ?? "";

  /* The values are checked before the lock, through the shared pool. Checked
     inside it, every write held a connection while it waited for another, and
     a burst of them waited on each other for ever. The new task has no id
     yet, so no value can name it. */
  const values = input.values && typeof input.values === "object" ? input.values : {};
  const sent: Record<string, TaskValue> = {};
  for (const [propertyId, raw] of Object.entries(values)) {
    const prop = await loadProperty(propertyId);
    if (prop.projectId !== projectId) continue;
    /* Keyed by the stored id, so an id sent in upper case is the same
       property as the defaults it is merged with. */
    sent[prop.id] = await coerceValue(prop, raw);
  }

  // The counter bump and the rank both have to see the same snapshot, so the
  // whole thing runs under the project lock.
  const { task, rewrote, ring } = await withProjectLock(projectId, async (tx) => {
    const [project] = await tx
      .update(projects)
      .set({ taskCounter: sql`${projects.taskCounter} + 1` })
      .where(eq(projects.id, projectId))
      .returning({ counter: projects.taskCounter, key: projects.key, typeBy: projects.typeBy });

    /* A task landing on the end asks `rankOnTheEnd`, which rewrites the tail
       first if the ranks there have grown too long. A task landing between two
       others cannot: the room above its neighbour is the next task's. Each
       reads the one or two rows around the place and no more. */
    let position: string;
    let rewrote = false;
    const after = input.afterId ? await rankedTask(tx, projectId, input.afterId) : undefined;
    const below = after ? await rankNeighbour(tx, projectId, after, "down") : undefined;
    if (after && below) {
      position = rankBetween(after.position, below.position);
    } else if (atTop && !input.afterId) {
      const first = await rankNeighbour(tx, projectId, null, "down");
      position = rankBefore(first?.position ?? null);
    } else {
      ({ position, rewrote } = await rankOnTheEnd(tx, projectId));
    }

    const [row] = await tx
      .insert(tasks)
      .values({
        projectId,
        number: project.counter,
        title,
        description,
        position,
        createdBy: user.id,
      })
      .returning();
    const task = { ...row, key: `${project.key}-${row.number}` };

    /* The parent goes through the same rule as the parent route, under the
       same lock. The new task has no parts, so only a parent that is a part
       itself is refused; a refusal writes no parent rather than no task. */
    let parentId: string | null = null;
    let parentNumber = 0;
    if (askedParent) {
      const [parent] = await tx
        .select({
          id: tasks.id,
          number: tasks.number,
          projectId: tasks.projectId,
          archivedAt: tasks.archivedAt,
          deletedAt: tasks.deletedAt,
        })
        .from(tasks)
        .where(eq(tasks.id, askedParent));
      if (parent && parent.projectId === projectId && !parent.archivedAt && !parent.deletedAt) {
        const touching = (await projectLinks(projectId, tx, PARENT)).filter(
          (e) => e.toId === parent.id,
        );
        /* A deleted task is off every board, so its rows refuse nothing. */
        const cards = await taskCards(
          touching.map((e) => e.fromId),
          tx,
        );
        const live = touching.filter((e) => !cards.get(e.fromId)?.gone);
        if (!parentRefusal(live, parent.id, task.id, () => "")) {
          await tx.insert(taskLinks).values({ fromId: parent.id, toId: task.id, kind: PARENT });
          parentId = parent.id;
          parentNumber = parent.number;
        }
      }
    }

    /* The seeds are written under the lock that wrote the task, as a rule in
       Settings is: a rule written beside this create either sees the task or
       is seen by the drop. A seed can hide another one, so the drop follows. */
    /* The type's defaults are written here and nowhere else, so a task an
       agent makes starts as one made from the composer does. A value the
       caller sent, empty or not, always wins over a default. */
    const props = await loadProperties(projectId, tx);
    const read = readDefaults(props, project.typeBy);
    const starts = startsWith(readTypeBy(project.typeBy, read), sent, read);
    const written = { ...starts, ...sent };
    for (const [propertyId, value] of Object.entries(written)) {
      await tx
        .insert(taskValues)
        .values({ taskId: task.id, propertyId, value })
        .onConflictDoUpdate({
          target: [taskValues.taskId, taskValues.propertyId],
          set: { value },
        });
    }
    /* Who the task names, as the drop will leave it, so a watcher knows from
       the line whether the task is its own without reading the board. */
    const shown = withoutHidden(written, props);
    const assigneeIds = [
      ...new Set(
        props
          .filter((p) => p.type === "person")
          .map((p) => shown[p.id])
          .filter((v): v is string => typeof v === "string" && v !== ""),
      ),
    ];
    const { ring } = await dropHidden(tx, {
      projectId,
      taskIds: Object.keys(written).length ? [task.id] : [],
      actorId: user.id,
      before: [
        {
          projectId,
          taskId: task.id,
          actorId: user.id,
          kind: "created",
          data: { title, assigneeIds, options: optionsOf(shown, props) },
        },
        ...(parentId
          ? [
              {
                projectId,
                taskId: task.id,
                actorId: user.id,
                kind: "link" as const,
                data: { action: "parented", parentKey: `${project.key}-${parentNumber}` },
              },
            ]
          : []),
      ],
    });
    /* The tab that made the task hears no bell, so the answer carries what
       was stored: the defaults, less what the drop took. Read back here, it
       cannot say one thing while the board says another. */
    const stored = await tx
      .select({ propertyId: taskValues.propertyId, value: taskValues.value })
      .from(taskValues)
      .where(eq(taskValues.taskId, task.id));
    const kept: Record<string, TaskValue> = {};
    for (const row of stored) kept[row.propertyId] = row.value as TaskValue;
    return { task: { ...task, values: kept, parentId }, rewrote, ring };
  });

  await ring();
  /* A rewrite moved rows this tab did not ask about, so it hears the bell
     too. So does a new part: the parent's count of parts is the server's. */
  const own = rewrote || task.parentId ? undefined : clientIdOf(req);
  await broadcast({ projectId, scope: "board", clientId: own });
  return json({ task }, 201);
});
