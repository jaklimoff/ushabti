import { afterEach, describe, expect, it, vi } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { rankSpread } from "@/lib/rank";

vi.mock("server-only", () => ({}));
vi.mock("@/db", () => import("@/test/db"));
vi.mock("next/headers", () => import("@/test/headers"));

const { db, pool } = await import("@/test/db");
const { projectMembers, taskLinks, tasks, taskValues } = await import("@/db/schema");
const { formerRows, loadBoard, loadSettings } = await import("@/lib/queries");
const { PREVIEW_COUNT } = await import("@/lib/card-view");
const { and, eq } = await import("drizzle-orm");
const { board, join, person, project } = await import("@/test/route");

/*
 * A board read joins the values and the blockers to its live tasks, so no
 * statement carries an id a task, and it finds who left once a person.
 */

type Who = Awaited<ReturnType<typeof person>>;
type Property = { id: string; name: string; type: string; options: { id: string }[] };

/** Many live tasks, each with a Status, so a list of ids would show. */
const MANY = 300;

async function seeded(owner: Who, count: number, archived = false) {
  const p = await project(owner);
  const props = ((await board(owner, p.id)) as { properties: Property[] }).properties;
  const status = props.find((x) => x.name === "Status")!;
  const assignee = props.find((x) => x.type === "person")!;
  const ranks = rankSpread(null, count);
  const rows = await db
    .insert(tasks)
    .values(
      ranks.map((position, i) => ({
        projectId: p.id,
        number: 1_000 + i,
        title: `Seed ${i}`,
        position,
        createdBy: owner.id,
        archivedAt: archived ? new Date() : null,
      })),
    )
    .returning({ id: tasks.id, number: tasks.number });
  await db
    .insert(taskValues)
    .values(
      rows.map((t) => ({ taskId: t.id, propertyId: status.id, value: status.options[0].id })),
    );
  return { p, rows, status, assignee };
}

/** The bind parameters of every statement sent while `run` runs. */
async function paramsOf(run: () => Promise<unknown>) {
  const seen: { sql: string; params: unknown[] }[] = [];
  const original = PGlite.prototype.query;
  const spy = vi.spyOn(PGlite.prototype, "query").mockImplementation(function (
    this: PGlite,
    ...args: Parameters<PGlite["query"]>
  ) {
    seen.push({ sql: String(args[0]), params: (args[1] as unknown[]) ?? [] });
    return original.apply(this, args) as ReturnType<PGlite["query"]>;
  });
  try {
    await run();
  } finally {
    spy.mockRestore();
  }
  return seen;
}

afterEach(() => vi.restoreAllMocks());

describe("A board read", { timeout: 60_000 }, () => {
  it("sends no list of task ids as parameters", async () => {
    const owner = await person("Ids Owner");
    const { p, rows } = await seeded(owner, MANY);
    const seen = await paramsOf(() => loadBoard(p.id, "owner", owner.id));
    expect(seen.length).toBeGreaterThan(0);
    const ids = new Set(rows.map((t) => t.id));
    for (const s of seen) {
      expect(s.params.filter((v) => ids.has(v as string))).toEqual([]);
      expect(s.params.length).toBeLessThan(50);
    }
  });

  it("answers the same values, blockers, parts and parents", async () => {
    const owner = await person("Same Owner");
    const { p, rows, status } = await seeded(owner, 5);
    const [blocked, blocker, parent, part, gone] = rows;
    const done = status.options[status.options.length - 1].id;
    await db
      .update(taskValues)
      .set({ value: done })
      .where(and(eq(taskValues.taskId, part.id), eq(taskValues.propertyId, status.id)));
    await db.insert(taskLinks).values([
      { fromId: blocker.id, toId: blocked.id, kind: "blocks" },
      { fromId: gone.id, toId: blocked.id, kind: "blocks" },
      { fromId: parent.id, toId: part.id, kind: "parent" },
    ]);
    // An archived blocker is over and draws nothing.
    await db.update(tasks).set({ archivedAt: new Date() }).where(eq(tasks.id, gone.id));

    const read = await loadBoard(p.id, "owner", owner.id);
    const of = (id: string) => read.tasks.find((t) => t.id === id)!;
    expect(read.tasks.map((t) => t.id)).not.toContain(gone.id);
    expect(of(blocked.id).values).toEqual({ [status.id]: status.options[0].id });
    expect(of(part.id).values).toEqual({ [status.id]: done });
    expect(of(blocked.id).blockedBy).toEqual([`${p.key}-${blocker.number}`]);
    expect(of(blocker.id).blockedBy).toEqual([]);
    expect(of(parent.id).parts).toEqual({ done: 1, total: 1 });
    expect(of(part.id).parentId).toBe(parent.id);
    expect(of(blocked.id).parentId).toBeNull();
  });

  it("reads Settings' preview values by the ids of its few tasks", async () => {
    const owner = await person("Preview Owner");
    const { p, rows } = await seeded(owner, MANY);
    const seen = await paramsOf(() => loadSettings(p.id, "owner", owner.id));
    const values = seen.filter((s) =>
      /from "task_values" where "task_values"."task_id" in/.test(s.sql),
    );
    expect(values).toHaveLength(1);
    expect(values[0].params.length).toBeLessThanOrEqual(PREVIEW_COUNT + 1);
    const ids = new Set(rows.map((t) => t.id));
    expect(values[0].params.every((v) => ids.has(v as string))).toBe(true);
  });
});

describe("Who left", { timeout: 60_000 }, () => {
  it("comes back once a person, in name order, from many archived tasks", async () => {
    const owner = await person("Left Owner");
    const { p, rows, assignee } = await seeded(owner, MANY, true);
    const zoe = await person("Zoe Left");
    const amy = await person("Amy Left");
    const stays = await person("Mia Stays");
    const deleted = await person("Del Only");
    for (const who of [zoe, amy, stays, deleted]) await join(p.id, who, "member");
    const named = [zoe, amy, stays];
    await db.insert(taskValues).values(
      rows.map((t, i) => ({
        taskId: t.id,
        propertyId: assignee.id,
        value: i === 0 ? deleted.id : named[i % 3].id,
      })),
    );
    await db.update(tasks).set({ deletedAt: new Date() }).where(eq(tasks.id, rows[0].id));
    for (const who of [zoe, amy, deleted])
      await db
        .delete(projectMembers)
        .where(and(eq(projectMembers.projectId, p.id), eq(projectMembers.userId, who.id)));

    const read = await loadBoard(p.id, "owner", owner.id);
    expect(read.former.map((f) => f.name)).toEqual(["Amy Left", "Zoe Left"]);
    expect(read.former.map((f) => f.id)).toEqual([amy.id, zoe.id]);
  });

  it("tests the uuid pattern only after the values are made distinct", async () => {
    const owner = await person("Plan Owner");
    const { p } = await seeded(owner, 10, true);
    const { sql, params } = formerRows(p.id).toSQL();
    const plan = (
      (await pool.query(`explain (costs off) ${sql}`, params)) as { rows: Record<string, string>[] }
    ).rows
      .map((r) => Object.values(r)[0])
      .join("\n");
    const lines = plan.split("\n");
    const depth = (l: string) => l.length - l.trimStart().length;
    /* The distinct of the values is the Unique over the sort by the value. */
    const sortAt = lines.findIndex((l) => /Sort Key: \(\(task_values\.value #>> /.test(l));
    expect(sortAt).toBeGreaterThan(-1);
    let uniqueAt = sortAt;
    while (uniqueAt >= 0 && !/^\s*(->\s+)?(Unique|HashAggregate)/.test(lines[uniqueAt])) uniqueAt--;
    expect(uniqueAt).toBeGreaterThan(-1);
    let end = uniqueAt + 1;
    while (end < lines.length && depth(lines[end]) > depth(lines[uniqueAt])) end++;
    /* Under the distinct no pattern runs; the pattern runs on what it hands up. */
    expect(lines.slice(uniqueAt, end).join("\n")).not.toMatch(/~\*/);
    expect(lines.slice(end).join("\n")).toMatch(/~\*/);
  });
});
